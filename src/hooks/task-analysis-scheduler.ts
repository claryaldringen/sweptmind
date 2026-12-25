export interface AnalyzableTask {
  id: string;
  title: string;
  isCompleted: boolean;
  aiAnalysis?: {
    analyzedTitle: string;
  } | null;
}

export interface AnalysisPolicy {
  /** Shortest time between two analyses of tasks in the current view */
  viewGapMs: number;
  /** Shortest time between two analyses of tasks outside the current view */
  backlogGapMs: number;
  /** How many tasks outside the current view one page load may analyse */
  backlogMaxPerSession: number;
  /** A task that failed this many times is left alone until the page is reloaded */
  maxAttemptsPerTask: number;
  /** Wait before retrying a failed task; doubles with each attempt */
  retryBaseMs: number;
  retryMaxMs: number;
  /** This many failures in a row pause all analysis */
  pauseAfterFailures: number;
  /** Length of the pause; doubles each time a pause follows a pause */
  pauseBaseMs: number;
  pauseMaxMs: number;
}

export const ANALYSIS_POLICY: AnalysisPolicy = {
  viewGapMs: 2_000,
  backlogGapMs: 30_000,
  backlogMaxPerSession: 30,
  maxAttemptsPerTask: 3,
  retryBaseMs: 30_000,
  retryMaxMs: 10 * 60_000,
  pauseAfterFailures: 3,
  pauseBaseMs: 60_000,
  pauseMaxMs: 15 * 60_000,
};

/**
 * - `success`: analysed
 * - `failure`: worth another try later (LLM outage, network)
 * - `skip`: this task cannot be analysed, others can (deleted meanwhile)
 * - `disabled`: nothing can be analysed (AI off, not premium, monthly limit used up)
 */
export type AnalysisOutcome = "success" | "failure" | "skip" | "disabled";

const STOP_CODES = new Set(["AI_NOT_CONFIGURED", "AI_PREMIUM_REQUIRED", "AI_LIMIT_REACHED"]);

/**
 * Reads the outcome off a failed analyzeTask mutation. The server sends a code in the
 * GraphQL error extensions; the message check covers plain errors (dev, older server).
 */
export function classifyAnalysisError(error: unknown): Exclude<AnalysisOutcome, "success"> {
  const graphQLErrors = (error as { errors?: unknown } | null)?.errors;
  if (Array.isArray(graphQLErrors)) {
    for (const item of graphQLErrors) {
      const code = (item as { extensions?: { code?: unknown } } | null)?.extensions?.code;
      if (typeof code !== "string") continue;
      if (STOP_CODES.has(code)) return "disabled";
      if (code === "AI_TASK_NOT_FOUND") return "skip";
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  if (
    message.includes("not configured") ||
    message.includes("Monthly AI analysis limit reached") ||
    message.includes("Premium subscription required")
  ) {
    return "disabled";
  }
  if (message.includes("Task not found")) return "skip";
  return "failure";
}

function needsAnalysis(task: AnalyzableTask): boolean {
  return !task.isCompleted && (!task.aiAnalysis || task.aiAnalysis.analyzedTitle !== task.title);
}

/** A changed title is a new thing to analyse. */
function keyOf(task: AnalyzableTask): string {
  return `${task.id}\n${task.title}`;
}

export interface AnalysisPick {
  task: AnalyzableTask;
  fromBacklog: boolean;
}

/**
 * Decides which task the background analysis asks about next, and when not to ask at all.
 *
 * Without it a failing LLM made every open tab repeat the same request every two seconds.
 * Failures now back off per task (with a cap on attempts) and, when they come in a row,
 * pause everything for a growing while. Tasks of the current view go first; the rest of
 * the account is worked through slowly and only up to a point.
 *
 * Pure bookkeeping — time comes in as an argument, the hook does the scheduling.
 */
export class TaskAnalysisScheduler {
  /** Analysed or given up on (by task id + title) */
  private readonly settled = new Set<string>();
  private readonly failures = new Map<string, { attempts: number; retryAt: number }>();
  private failuresInRow = 0;
  private pauses = 0;
  private pausedUntil = 0;
  private lastStartedAt = Number.NEGATIVE_INFINITY;
  private backlogStarted = 0;
  private disabled = false;
  private current: AnalysisPick | null = null;

  constructor(private readonly policy: AnalysisPolicy = ANALYSIS_POLICY) {}

  get isDisabled(): boolean {
    return this.disabled;
  }

  /** The time until which nothing is analysed (0 when not paused). */
  get pausedUntilTime(): number {
    return this.pausedUntil;
  }

  /** Called when AI gets (re)enabled for the user — a previous refusal no longer holds. */
  enable(): void {
    this.disabled = false;
  }

  /** The task to analyse now, or null when it is not time for any. */
  next(
    view: AnalyzableTask[],
    backlog: AnalyzableTask[] | undefined,
    now: number,
  ): AnalysisPick | null {
    if (this.disabled || this.current || now < this.pausedUntil) return null;

    const sinceLast = now - this.lastStartedAt;
    if (sinceLast < this.policy.viewGapMs) return null;

    const fromView = view.find((t) => this.isReady(t, now));
    if (fromView) return { task: fromView, fromBacklog: false };

    if (
      !backlog ||
      sinceLast < this.policy.backlogGapMs ||
      this.backlogStarted >= this.policy.backlogMaxPerSession
    ) {
      return null;
    }
    const fromBacklog = backlog.find((t) => this.isReady(t, now));
    return fromBacklog ? { task: fromBacklog, fromBacklog: true } : null;
  }

  start(pick: AnalysisPick, now: number): void {
    this.current = pick;
    this.lastStartedAt = now;
    if (pick.fromBacklog) this.backlogStarted++;
  }

  finish(outcome: AnalysisOutcome, now: number): void {
    const pick = this.current;
    this.current = null;
    if (!pick) return;
    const key = keyOf(pick.task);

    if (outcome === "disabled") {
      this.disabled = true;
      return;
    }
    if (outcome === "skip") {
      this.settled.add(key);
      return;
    }
    if (outcome === "success") {
      this.settled.add(key);
      this.failures.delete(key);
      this.failuresInRow = 0;
      this.pauses = 0;
      return;
    }

    const attempts = (this.failures.get(key)?.attempts ?? 0) + 1;
    if (attempts >= this.policy.maxAttemptsPerTask) {
      this.settled.add(key);
      this.failures.delete(key);
    } else {
      const delay = Math.min(this.policy.retryBaseMs * 2 ** (attempts - 1), this.policy.retryMaxMs);
      this.failures.set(key, { attempts, retryAt: now + delay });
    }

    this.failuresInRow++;
    if (this.failuresInRow >= this.policy.pauseAfterFailures) {
      const pause = Math.min(this.policy.pauseBaseMs * 2 ** this.pauses, this.policy.pauseMaxMs);
      this.pausedUntil = now + pause;
      this.pauses++;
      this.failuresInRow = 0;
    }
  }

  private isReady(task: AnalyzableTask, now: number): boolean {
    if (!needsAnalysis(task)) return false;
    const key = keyOf(task);
    if (this.settled.has(key)) return false;
    const failure = this.failures.get(key);
    return !failure || failure.retryAt <= now;
  }
}
