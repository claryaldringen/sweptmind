export interface LlmAnalysisStep {
  title: string;
  listName: string | null;
  dependsOn: number | null;
}

export interface LlmCallIntent {
  name: string;
  reason: string | null;
}

export interface LlmShoppingItemSuggestion {
  action: "add_to_task" | "create_in_list";
  target: string;
  confidence: number;
  reason: string;
}

export interface LlmShoppingItem {
  stepTitle: string;
  suggestions: LlmShoppingItemSuggestion[];
}

export interface LlmResponse {
  isActionable: boolean;
  suggestion: string | null;
  suggestedTitle: string | null;
  projectName: string | null;
  steps: LlmAnalysisStep[] | null;
  duplicateTaskId: string | null;
  callIntent: LlmCallIntent | null;
  shoppingDistribution: LlmShoppingItem[] | null;
}

export interface LlmContext {
  lists: string[];
  tasks: { id: string; title: string }[];
  deviceContext: string | null;
  listName: string | null;
  steps: string[];
  completedTaskHistory: {
    title: string;
    listName: string;
    hadSteps: boolean;
    completedAt: string;
  }[];
}

/**
 * - `timeout`: no answer within the time limit
 * - `unavailable`: the provider could not be reached or refused the request
 * - `invalid_response`: the provider answered (and billed), but not with something usable
 */
export type LlmErrorKind = "timeout" | "unavailable" | "invalid_response";

/** Failure of the LLM call itself — lets callers tell an outage from their own bugs. */
export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "LlmError";
  }
}

export interface ILlmProvider {
  analyzeTask(
    title: string,
    locale: string,
    context: LlmContext,
    model?: string,
  ): Promise<LlmResponse>;
  /** Returns true if the provider has a valid API key / endpoint configured. */
  isConfigured(): boolean;
}
