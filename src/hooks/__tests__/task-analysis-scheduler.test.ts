import { describe, it, expect } from "vitest";
import {
  TaskAnalysisScheduler,
  classifyAnalysisError,
  type AnalysisOutcome,
  type AnalysisPolicy,
  type AnalyzableTask,
} from "../task-analysis-scheduler";

const policy: AnalysisPolicy = {
  viewGapMs: 2_000,
  backlogGapMs: 30_000,
  backlogMaxPerSession: 2,
  maxAttemptsPerTask: 3,
  retryBaseMs: 30_000,
  retryMaxMs: 60_000,
  pauseAfterFailures: 3,
  pauseBaseMs: 60_000,
  pauseMaxMs: 120_000,
};

function task(id: string, overrides: Partial<AnalyzableTask> = {}): AnalyzableTask {
  return { id, title: `Task ${id}`, isCompleted: false, aiAnalysis: null, ...overrides };
}

/** Runs one analysis to its end; returns the analysed task id (null when nothing was due). */
function run(
  scheduler: TaskAnalysisScheduler,
  view: AnalyzableTask[],
  backlog: AnalyzableTask[] | undefined,
  now: number,
  outcome: AnalysisOutcome,
): string | null {
  const pick = scheduler.next(view, backlog, now);
  if (!pick) return null;
  scheduler.start(pick, now);
  scheduler.finish(outcome, now);
  return pick.task.id;
}

describe("TaskAnalysisScheduler", () => {
  it("bere úkoly aktuálního pohledu popořadě a každý jen jednou", () => {
    const s = new TaskAnalysisScheduler(policy);
    const view = [task("a"), task("b")];

    expect(run(s, view, undefined, 0, "success")).toBe("a");
    expect(run(s, view, undefined, 2_000, "success")).toBe("b");
    expect(run(s, view, undefined, 4_000, "success")).toBeNull();
  });

  it("přeskočí splněné a už analyzované úkoly, změněný název analyzuje znovu", () => {
    const s = new TaskAnalysisScheduler(policy);
    const analysed = task("a", { aiAnalysis: { analyzedTitle: "Task a" } });
    const completed = task("b", { isCompleted: true });
    expect(s.next([analysed, completed], undefined, 0)).toBeNull();

    const view = [task("c")];
    expect(run(s, view, undefined, 0, "success")).toBe("c");
    // Same id, new title — and the stale analysis still on it
    const renamed = [task("c", { title: "Renamed", aiAnalysis: { analyzedTitle: "Task c" } })];
    expect(run(s, renamed, undefined, 2_000, "success")).toBe("c");
    expect(s.next(renamed, undefined, 4_000)).toBeNull();
  });

  it("neposílá dvě analýzy naráz ani rychleji než viewGapMs", () => {
    const s = new TaskAnalysisScheduler(policy);
    const view = [task("a"), task("b")];

    const pick = s.next(view, undefined, 0)!;
    s.start(pick, 0);
    expect(s.next(view, undefined, 5_000)).toBeNull();
    s.finish("success", 5_000);

    expect(s.next(view, undefined, 1_999)).toBeNull();
    expect(s.next(view, undefined, 5_000)?.task.id).toBe("b");
  });

  it("po chybě zkouší úkol znovu až po prodlužující se pauze", () => {
    const s = new TaskAnalysisScheduler({ ...policy, pauseAfterFailures: 99 });
    const view = [task("a")];

    expect(run(s, view, undefined, 0, "failure")).toBe("a");
    expect(s.next(view, undefined, 29_999)).toBeNull();
    expect(run(s, view, undefined, 30_000, "failure")).toBe("a");
    // Second failure waits twice as long
    expect(s.next(view, undefined, 30_000 + 59_999)).toBeNull();
    expect(s.next(view, undefined, 30_000 + 60_000)?.task.id).toBe("a");
  });

  it("úkol po maxAttemptsPerTask chybách vzdá", () => {
    const s = new TaskAnalysisScheduler({ ...policy, pauseAfterFailures: 99 });
    const view = [task("a")];
    let now = 0;
    for (let attempt = 0; attempt < policy.maxAttemptsPerTask; attempt++) {
      expect(run(s, view, undefined, now, "failure")).toBe("a");
      now += 24 * 3_600_000;
    }

    expect(s.next(view, undefined, now)).toBeNull();
  });

  it("jeden rozbitý úkol nezdrží ostatní", () => {
    const s = new TaskAnalysisScheduler(policy);
    const view = [task("a"), task("b")];

    expect(run(s, view, undefined, 0, "failure")).toBe("a");
    expect(run(s, view, undefined, 2_000, "success")).toBe("b");
  });

  it("po sérii chyb pozastaví všechno a pauza se při opakování prodlužuje", () => {
    const s = new TaskAnalysisScheduler(policy);
    const view = Array.from({ length: 20 }, (_, i) => task(String(i)));
    let now = 0;

    for (let i = 0; i < policy.pauseAfterFailures; i++) {
      expect(run(s, view, undefined, now, "failure")).not.toBeNull();
      now += 2_000;
    }
    const firstPauseEnd = s.pausedUntilTime;
    expect(firstPauseEnd).toBe(now - 2_000 + policy.pauseBaseMs);
    expect(s.next(view, undefined, firstPauseEnd - 1)).toBeNull();

    now = firstPauseEnd;
    for (let i = 0; i < policy.pauseAfterFailures; i++) {
      expect(run(s, view, undefined, now, "failure")).not.toBeNull();
      now += 2_000;
    }
    expect(s.pausedUntilTime - (now - 2_000)).toBe(policy.pauseBaseMs * 2);

    // Capped
    now = s.pausedUntilTime;
    for (let i = 0; i < policy.pauseAfterFailures; i++) {
      run(s, view, undefined, now, "failure");
      now += 2_000;
    }
    expect(s.pausedUntilTime - (now - 2_000)).toBe(policy.pauseMaxMs);
  });

  it("při výpadku LLM pošle za hodinu nanejvýš pár desítek požadavků místo 1800", () => {
    const s = new TaskAnalysisScheduler();
    const view = Array.from({ length: 200 }, (_, i) => task(String(i)));
    let requests = 0;
    for (let now = 0; now < 3_600_000; now += 2_000) {
      if (run(s, view, view, now, "failure")) requests++;
    }

    expect(requests).toBeLessThanOrEqual(25);
  });

  it("úspěch vynuluje počítání chyb v řadě", () => {
    const s = new TaskAnalysisScheduler(policy);
    const view = Array.from({ length: 10 }, (_, i) => task(String(i)));

    run(s, view, undefined, 0, "failure");
    run(s, view, undefined, 2_000, "failure");
    run(s, view, undefined, 4_000, "success");
    run(s, view, undefined, 6_000, "failure");
    run(s, view, undefined, 8_000, "failure");

    expect(s.pausedUntilTime).toBe(0);
  });

  it("zbytek účtu analyzuje až po aktuálním pohledu, pomalu a jen do limitu", () => {
    const s = new TaskAnalysisScheduler(policy);
    const view = [task("v")];
    const backlog = [task("v"), task("b1"), task("b2"), task("b3")];

    expect(run(s, view, backlog, 0, "success")).toBe("v");
    // The view is done, but the backlog has to wait for its own, longer gap
    expect(s.next(view, backlog, 2_000)).toBeNull();
    expect(run(s, view, backlog, 30_000, "success")).toBe("b1");
    expect(s.next(view, backlog, 32_000)).toBeNull();
    expect(run(s, view, backlog, 60_000, "success")).toBe("b2");
    // backlogMaxPerSession reached
    expect(s.next(view, backlog, 10 * 60_000)).toBeNull();
    // ...which does not stop tasks the user is looking at
    expect(run(s, [task("new")], backlog, 10 * 60_000, "success")).toBe("new");
  });

  it("po odmítnutí serverem (AI vypnuté, limit) už nic neposílá, dokud se AI znovu nezapne", () => {
    const s = new TaskAnalysisScheduler(policy);
    const view = [task("a"), task("b")];

    run(s, view, undefined, 0, "disabled");
    expect(s.isDisabled).toBe(true);
    expect(s.next(view, undefined, 60 * 60_000)).toBeNull();

    s.enable();
    expect(s.next(view, undefined, 60 * 60_000)?.task.id).toBe("a");
  });

  it("smazaný úkol přeskočí bez počítání chyby", () => {
    const s = new TaskAnalysisScheduler({ ...policy, pauseAfterFailures: 1 });
    const view = [task("a"), task("b")];

    run(s, view, undefined, 0, "skip");

    expect(s.pausedUntilTime).toBe(0);
    expect(s.next(view, undefined, 2_000)?.task.id).toBe("b");
  });
});

describe("classifyAnalysisError", () => {
  const graphQLError = (code: string, message = "Unexpected error.") =>
    Object.assign(new Error(message), { errors: [{ message, extensions: { code } }] });

  it.each(["AI_NOT_CONFIGURED", "AI_PREMIUM_REQUIRED", "AI_LIMIT_REACHED"])(
    "%s vypíná analýzu",
    (code) => {
      expect(classifyAnalysisError(graphQLError(code))).toBe("disabled");
    },
  );

  it("AI_TASK_NOT_FOUND přeskočí jen ten úkol", () => {
    expect(classifyAnalysisError(graphQLError("AI_TASK_NOT_FOUND"))).toBe("skip");
  });

  it("výpadek LLM, síťová a maskovaná chyba jsou důvod zkusit to později", () => {
    expect(classifyAnalysisError(graphQLError("AI_PROVIDER_TIMEOUT"))).toBe("failure");
    expect(classifyAnalysisError(new TypeError("Failed to fetch"))).toBe("failure");
    expect(classifyAnalysisError(new Error("Unexpected error."))).toBe("failure");
    expect(classifyAnalysisError("boom")).toBe("failure");
  });

  it("pozná i nemaskovanou zprávu bez kódu", () => {
    expect(classifyAnalysisError(new Error("AI is not configured"))).toBe("disabled");
    expect(classifyAnalysisError(new Error("Monthly AI analysis limit reached (500/500)"))).toBe(
      "disabled",
    );
    expect(classifyAnalysisError(new Error("Task not found"))).toBe("skip");
  });
});
