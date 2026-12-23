import type { TaskAiAnalysis } from "../entities/task-ai-analysis";
import type { ITaskAiAnalysisRepository } from "../repositories/task-ai-analysis.repository";
import type { ITaskRepository } from "../repositories/task.repository";
import type { IListRepository } from "../repositories/list.repository";
import type { IUserRepository } from "../repositories/user.repository";
import type { IAiUsageRepository } from "../repositories/ai-usage.repository";
import type { IStepRepository } from "../repositories/step.repository";
import type { AiContextTask, IAiContextRepository } from "../repositories/ai-context.repository";
import { LlmError, type ILlmProvider } from "../ports/llm-provider";
import type { SubscriptionService } from "./subscription.service";
import { getModelConfig } from "../config/ai-models";

export type AiAnalysisErrorCode =
  | "AI_PREMIUM_REQUIRED"
  | "AI_NOT_CONFIGURED"
  | "AI_LIMIT_REACHED"
  | "AI_TASK_NOT_FOUND";

/** A refusal the client should not retry — as opposed to an LLM outage (LlmError). */
export class AiAnalysisError extends Error {
  constructor(
    readonly code: AiAnalysisErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AiAnalysisError";
  }
}

/**
 * Bounds of what one analysis sends to the LLM. A prompt must not grow with the size of
 * the account: it costs tokens on every call and eventually overflows the model's context.
 */
export const AI_CONTEXT_LIMITS = {
  /** Open tasks read from the DB as candidates (newest first) */
  activeTaskCandidates: 300,
  /** Open task titles sent for duplicate detection */
  taskTitles: 100,
  /** Characters of all sent open task titles together */
  taskTitleChars: 6000,
  /** Characters of a single title (longer ones are cut) */
  titleChars: 200,
  /** Recently completed tasks sent for shopping patterns */
  completedTasks: 30,
  lists: 100,
  steps: 50,
} as const;

function clip(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}

/**
 * Picks the open tasks the LLM gets to see: tasks of the analysed task's list first
 * (the likeliest duplicates), then the rest in the given order, until either the count
 * or the character budget is used up.
 */
export function selectContextTasks(
  candidates: AiContextTask[],
  analysedTaskId: string,
  analysedListId: string | null,
  limits: { taskTitles: number; taskTitleChars: number; titleChars: number } = AI_CONTEXT_LIMITS,
): { id: string; title: string }[] {
  const others = candidates.filter((t) => t.id !== analysedTaskId);
  const ordered = [
    ...others.filter((t) => t.listId === analysedListId),
    ...others.filter((t) => t.listId !== analysedListId),
  ];
  const selected: { id: string; title: string }[] = [];
  let chars = 0;
  for (const task of ordered) {
    if (selected.length >= limits.taskTitles) break;
    const title = clip(task.title, limits.titleChars);
    if (chars + title.length > limits.taskTitleChars) break;
    chars += title.length;
    selected.push({ id: task.id, title });
  }
  return selected;
}

function currentYearMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

export class AiService {
  /** Analyses in progress — a second tab asking for the same task shares the LLM call. */
  private readonly inFlight = new Map<string, Promise<TaskAiAnalysis>>();

  constructor(
    private readonly analysisRepo: ITaskAiAnalysisRepository,
    private readonly taskRepo: ITaskRepository,
    private readonly listRepo: IListRepository,
    private readonly defaultLlm: ILlmProvider,
    private readonly subscriptionService: SubscriptionService,
    private readonly userRepo: IUserRepository,
    private readonly aiUsageRepo: IAiUsageRepository,
    private readonly stepRepo: IStepRepository,
    private readonly contextRepo: IAiContextRepository,
  ) {}

  async getUsage(userId: string): Promise<{ used: number; limit: number; model: string }> {
    const user = await this.userRepo.findById(userId);
    const model = user?.llmModel ?? "gpt-4o-mini";
    const config = getModelConfig(model);
    const usage = await this.aiUsageRepo.getByUserAndMonth(userId, currentYearMonth());
    return {
      used: usage?.analysisCount ?? 0,
      limit: config.monthlyLimit,
      model: config.id,
    };
  }

  async analyzeTask(taskId: string, userId: string, locale = "en"): Promise<TaskAiAnalysis> {
    const isPremium = await this.subscriptionService.isPremium(userId);
    if (!isPremium) {
      throw new AiAnalysisError("AI_PREMIUM_REQUIRED", "Premium subscription required");
    }

    const user = await this.userRepo.findById(userId);
    if (user && !user.aiEnabled) {
      throw new AiAnalysisError("AI_NOT_CONFIGURED", "AI is not configured");
    }

    if (!this.defaultLlm.isConfigured()) {
      throw new AiAnalysisError("AI_NOT_CONFIGURED", "AI is not configured");
    }

    const task = await this.taskRepo.findById(taskId, userId);
    if (!task) {
      throw new AiAnalysisError("AI_TASK_NOT_FOUND", "Task not found");
    }

    // Check cache — return if title hasn't changed and result is complete
    const cached = await this.analysisRepo.findByTaskId(taskId);
    if (cached && cached.analyzedTitle === task.title) {
      const needsReanalysis =
        !cached.isActionable &&
        !cached.decomposition &&
        !cached.suggestedTitle &&
        !cached.duplicateTaskId &&
        !cached.callIntent &&
        !cached.shoppingDistribution;
      if (!needsReanalysis) return cached;
    }

    const model = user?.llmModel ?? "gpt-4o-mini";
    const key = `${userId}:${taskId}:${locale}:${task.title}`;
    const running = this.inFlight.get(key);
    if (running) return running;

    const analysis = this.runAnalysis(task, userId, locale, model).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, analysis);
    return analysis;
  }

  private async runAnalysis(
    task: { id: string; title: string; listId: string; deviceContext: string | null },
    userId: string,
    locale: string,
    model: string,
  ): Promise<TaskAiAnalysis> {
    const taskId = task.id;
    const limit = getModelConfig(model).monthlyLimit;
    const limitError = () =>
      new AiAnalysisError(
        "AI_LIMIT_REACHED",
        `Monthly AI analysis limit reached (${limit}/${limit})`,
      );

    // Cheap early exit; the binding check is the atomic reservation below
    const yearMonth = currentYearMonth();
    const usage = await this.aiUsageRepo.getByUserAndMonth(userId, yearMonth);
    if ((usage?.analysisCount ?? 0) >= limit) throw limitError();

    // Context for the prompt: only the columns it uses, capped in the DB and again below
    const [lists, activeCandidates, steps, completedTasks] = await Promise.all([
      this.listRepo.findByUser(userId),
      this.contextRepo.findActiveTasks(userId, AI_CONTEXT_LIMITS.activeTaskCandidates),
      this.stepRepo.findByTask(taskId),
      this.contextRepo.findRecentCompleted(userId, AI_CONTEXT_LIMITS.completedTasks),
    ]);
    const listNameById = new Map(lists.map((l) => [l.id, l.name]));
    const otherTasks = selectContextTasks(activeCandidates, taskId, task.listId);
    const promptSteps = steps.slice(0, AI_CONTEXT_LIMITS.steps);

    const completedTaskHistory = completedTasks.map((t) => ({
      title: clip(t.title, AI_CONTEXT_LIMITS.titleChars),
      listName: listNameById.get(t.listId) ?? "unknown",
      hadSteps: t.hadSteps,
      completedAt: t.completedAt?.toISOString().slice(0, 10) ?? "",
    }));

    // Reserve before calling: parallel requests cannot all slip under the limit, and an
    // answer that was paid for stays counted even if we fail to use or store it.
    const reserved = await this.aiUsageRepo.reserve(userId, yearMonth, limit);
    if (!reserved) throw limitError();

    // Single prompt handles analysis, decomposition, duplicate detection, call intent, and shopping distribution
    let result;
    try {
      result = await this.defaultLlm.analyzeTask(
        clip(task.title, AI_CONTEXT_LIMITS.titleChars * 2),
        locale,
        {
          lists: lists.slice(0, AI_CONTEXT_LIMITS.lists).map((l) => l.name),
          tasks: otherTasks,
          deviceContext: task.deviceContext,
          listName: listNameById.get(task.listId) ?? null,
          steps: promptSteps.map((s) => clip(s.title, AI_CONTEXT_LIMITS.titleChars)),
          completedTaskHistory,
        },
        model,
      );
    } catch (error) {
      // Refund when we got no answer (unreachable, refused, timed out): an outage must
      // not eat the user's monthly budget, and the client backs off, so the retries it
      // allows are bounded. An answer we could not use was generated and billed — that
      // one stays counted, as does everything after this point.
      if (error instanceof LlmError && error.kind !== "invalid_response") {
        await this.aiUsageRepo.release(userId, yearMonth).catch(() => {});
      }
      throw error;
    }

    // Resolve shopping distribution names to IDs
    let resolvedDistribution = result.shoppingDistribution;
    if (resolvedDistribution) {
      for (const item of resolvedDistribution) {
        const matchedStep = steps.find(
          (s) => s.title.toLowerCase() === item.stepTitle.toLowerCase(),
        );
        for (const suggestion of item.suggestions) {
          const target = suggestion.target.toLowerCase();
          if (!target) {
            (suggestion as { targetId?: string | null }).targetId = null;
          } else if (suggestion.action === "add_to_task") {
            const matchedTask = otherTasks.find(
              (t) =>
                t.title.toLowerCase().includes(target) || target.includes(t.title.toLowerCase()),
            );
            (suggestion as { targetId?: string | null }).targetId = matchedTask?.id ?? null;
          } else {
            const matchedList = lists.find((l) => l.name.toLowerCase() === target);
            (suggestion as { targetId?: string | null }).targetId = matchedList?.id ?? null;
          }
        }
        item.suggestions = item.suggestions.filter(
          (s) => (s as { targetId?: string | null }).targetId != null,
        );
        (item as { stepId?: string | null }).stepId = matchedStep?.id ?? null;
      }
      resolvedDistribution = resolvedDistribution.filter((i) => i.suggestions.length > 0);
      if (resolvedDistribution.length === 0) resolvedDistribution = null;
    }

    // The model only ever saw `otherTasks`; anything else is invented (or injected by a
    // task title) and must not be stored as a link to a task.
    const duplicateTaskId =
      result.duplicateTaskId && otherTasks.some((t) => t.id === result.duplicateTaskId)
        ? result.duplicateTaskId
        : null;

    // Cache result
    return this.analysisRepo.upsert({
      taskId,
      isActionable: result.isActionable,
      suggestion: result.suggestion,
      suggestedTitle: result.suggestedTitle,
      projectName: result.projectName,
      decomposition: result.steps,
      duplicateTaskId,
      callIntent: result.callIntent,
      shoppingDistribution: resolvedDistribution
        ? resolvedDistribution.map((item) => ({
            stepId: (item as { stepId?: string | null }).stepId ?? null,
            stepTitle: item.stepTitle,
            suggestions: item.suggestions.map((s) => ({
              action: s.action,
              target: s.target,
              targetId: (s as { targetId?: string | null }).targetId ?? null,
              confidence: s.confidence,
              reason: s.reason,
            })),
          }))
        : null,
      analyzedTitle: task.title,
    });
  }

  /** Pre-mark tasks as actionable (e.g. after decomposition — no LLM call). */
  async markActionable(taskIds: string[], userId: string): Promise<void> {
    const owned = await this.contextRepo.findOwnedTasks([...new Set(taskIds)], userId);
    await this.analysisRepo.upsertMany(
      owned.map((task) => ({
        taskId: task.id,
        isActionable: true,
        suggestion: null,
        suggestedTitle: null,
        projectName: null,
        decomposition: null,
        duplicateTaskId: null,
        callIntent: null,
        shoppingDistribution: null,
        analyzedTitle: task.title,
      })),
    );
  }
}
