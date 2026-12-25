import {
  LlmError,
  type LlmResponse,
  type LlmContext,
  type LlmCallIntent,
  type LlmShoppingItem,
} from "@/domain/ports/llm-provider";

/** An analysis that takes longer is useless to the list it was meant to annotate. */
export const LLM_TIMEOUT_MS = 20_000;

/**
 * fetch with a time limit; network failures and timeouts become an LlmError so the
 * caller can tell them apart from an unusable answer.
 */
export async function fetchLlm(
  url: string,
  init: RequestInit,
  timeoutMs = LLM_TIMEOUT_MS,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new LlmError("timeout", `LLM request timed out after ${timeoutMs} ms`, {
        cause: error,
      });
    }
    throw new LlmError("unavailable", "LLM request failed", { cause: error });
  }
}

/** The response body as JSON; a body cut off by the time limit counts as a timeout. */
export async function readLlmJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new LlmError("timeout", "LLM response timed out", { cause: error });
    }
    throw new LlmError("invalid_response", "LLM response is not JSON", { cause: error });
  }
}

/** The model's JSON answer (it is asked for JSON, but nothing guarantees it). */
export function parseLlmContent(content: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(content);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch (error) {
    throw new LlmError("invalid_response", "LLM answer is not valid JSON", { cause: error });
  }
  throw new LlmError("invalid_response", "LLM answer is not a JSON object");
}

export function formatUserMessage(title: string, context: LlmContext): string {
  const taskList =
    context.tasks.length > 0
      ? context.tasks.map((t) => `- [${t.id}] ${t.title}`).join("\n")
      : "(none)";
  let msg = `Task: "${title}"`;
  if (context.listName) msg += `\nList: ${context.listName}`;
  if (context.deviceContext) msg += `\nDevice context: ${context.deviceContext}`;
  msg += `\nUser's lists: ${context.lists.join(", ") || "(none)"}`;
  msg += `\nUser's existing tasks:\n${taskList}`;
  if (context.steps.length > 0) {
    msg += `\nTask steps (items):\n${context.steps.map((s) => `- ${s}`).join("\n")}`;
  }
  if (context.completedTaskHistory.length > 0) {
    const history = context.completedTaskHistory
      .map(
        (t) =>
          `- "${t.title}" in list "${t.listName}"${t.hadSteps ? " (had steps)" : ""}, completed ${t.completedAt}`,
      )
      .join("\n");
    msg += `\nRecent completed tasks (patterns):\n${history}`;
  }
  return msg;
}

function parseCallIntent(parsed: Record<string, unknown>): LlmCallIntent | null {
  if (parsed.callIntent && typeof parsed.callIntent === "object") {
    const ci = parsed.callIntent as Record<string, unknown>;
    if (typeof ci.name === "string" && ci.name) {
      return { name: ci.name, reason: (ci.reason as string) ?? null };
    }
  }
  return null;
}

function parseSteps(parsed: Record<string, unknown>): LlmResponse["steps"] {
  if (!Array.isArray(parsed.steps)) return null;
  const steps = parsed.steps
    .map((s: Record<string, unknown>) => ({
      title: String(s.title ?? s.step ?? s.name ?? "").trim(),
      listName: (s.listName as string | null) ?? null,
      dependsOn: typeof s.dependsOn === "number" ? s.dependsOn : null,
    }))
    .filter((s) => s.title.length > 0);
  return steps.length > 0 ? steps : null;
}

function parseShoppingDistribution(parsed: Record<string, unknown>): LlmShoppingItem[] | null {
  if (!Array.isArray(parsed.shoppingDistribution)) return null;
  const items = (parsed.shoppingDistribution as Record<string, unknown>[])
    .map((item) => ({
      stepTitle: String(item.stepTitle ?? "").trim(),
      suggestions: Array.isArray(item.suggestions)
        ? (item.suggestions as Record<string, unknown>[])
            .filter((s) => typeof s.confidence === "number" && (s.confidence as number) >= 0.5)
            .map((s) => ({
              action:
                s.action === "create_in_list"
                  ? ("create_in_list" as const)
                  : ("add_to_task" as const),
              target: String(s.target ?? "").trim(),
              confidence: s.confidence as number,
              reason: String(s.reason ?? "").trim(),
            }))
        : [],
    }))
    .filter((item) => item.stepTitle && item.suggestions.length > 0);
  return items.length > 0 ? items : null;
}

export function parseResponse(parsed: Record<string, unknown>): LlmResponse {
  const callIntent = parseCallIntent(parsed);
  const shoppingDistribution = parseShoppingDistribution(parsed);
  if (shoppingDistribution) {
    return {
      isActionable: false,
      suggestion: null,
      suggestedTitle: null,
      projectName: null,
      steps: null,
      duplicateTaskId: null,
      callIntent,
      shoppingDistribution,
    };
  }
  if (parsed.isActionable) {
    return {
      isActionable: true,
      suggestion: null,
      suggestedTitle: null,
      projectName: null,
      steps: null,
      duplicateTaskId: null,
      callIntent,
      shoppingDistribution: null,
    };
  }
  return {
    isActionable: false,
    suggestion: (parsed.suggestion as string) ?? null,
    suggestedTitle: (parsed.suggestedTitle as string) ?? null,
    projectName: (parsed.projectName as string) ?? null,
    duplicateTaskId: (parsed.duplicateTaskId as string) ?? null,
    steps: parseSteps(parsed),
    callIntent,
    shoppingDistribution: null,
  };
}
