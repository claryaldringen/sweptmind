import { useEffect, useRef, useState } from "react";
import { gql } from "@apollo/client";
import { useMutation } from "@apollo/client/react";
import { useTranslations } from "@/lib/i18n";
import {
  TaskAnalysisScheduler,
  classifyAnalysisError,
  type AnalyzableTask,
} from "./task-analysis-scheduler";

/** How often the hook looks for work while the tab is visible. */
const TICK_MS = 2_000;

/**
 * One per tab, not per list: backoff must survive navigating between lists, otherwise
 * every navigation would start hammering a failing LLM again.
 */
const scheduler = new TaskAnalysisScheduler();

/**
 * Whether analysis was on the last time any list looked. A refusal from the server
 * (monthly limit, AI off) is forgotten only when this flips from off to on — not on
 * every navigation between lists, which would retry the refused request each time.
 */
let wasEnabled = false;

const ANALYZE_TASK = gql`
  mutation AnalyzeTask($taskId: String!, $locale: String) {
    analyzeTask(taskId: $taskId, locale: $locale) {
      id
      taskId
      isActionable
      suggestion
      suggestedTitle
      projectName
      decomposition {
        title
        listName
        dependsOn
      }
      duplicateTaskId
      callIntent {
        name
        reason
      }
      shoppingDistribution {
        stepId
        stepTitle
        suggestions {
          action
          target
          targetId
          confidence
          reason
        }
      }
      analyzedTitle
    }
  }
`;

interface AnalyzeTaskResult {
  analyzeTask: {
    id: string;
    taskId: string;
    isActionable: boolean;
    suggestion: string | null;
    suggestedTitle: string | null;
    projectName: string | null;
    decomposition: { title: string; listName: string | null; dependsOn: number | null }[] | null;
    duplicateTaskId: string | null;
    callIntent: { name: string; reason: string | null } | null;
    analyzedTitle: string;
  } | null;
}

/**
 * Analyses tasks with AI in the background, one at a time: tasks of the current view
 * first, the rest of the account slowly (see TaskAnalysisScheduler for the pacing and
 * for what happens when the LLM fails). Nothing is sent while the tab is hidden or offline.
 *
 * Returns the id of the task being analysed right now (null when idle).
 */
export function useTaskAnalysis(
  tasks: AnalyzableTask[],
  enabled: boolean,
  allTasks?: AnalyzableTask[],
): string | null {
  const { locale } = useTranslations();
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const tasksRef = useRef(tasks);
  const allTasksRef = useRef(allTasks);
  useEffect(() => {
    tasksRef.current = tasks;
    allTasksRef.current = allTasks;
  });

  const [analyzeTask] = useMutation<AnalyzeTaskResult>(ANALYZE_TASK, {
    update(cache, { data }) {
      if (!data?.analyzeTask) return;
      const analysis = data.analyzeTask;
      cache.modify({
        id: cache.identify({ __typename: "Task", id: analysis.taskId }),
        fields: {
          aiAnalysis() {
            return cache.writeFragment({
              data: analysis,
              fragment: gql`
                fragment NewAiAnalysis on TaskAiAnalysis {
                  id
                  taskId
                  isActionable
                  suggestion
                  suggestedTitle
                  projectName
                  decomposition {
                    title
                    listName
                    dependsOn
                  }
                  duplicateTaskId
                  callIntent {
                    name
                    reason
                  }
                  shoppingDistribution {
                    stepId
                    stepTitle
                    suggestions {
                      action
                      target
                      targetId
                      confidence
                      reason
                    }
                  }
                  analyzedTitle
                }
              `,
            });
          },
        },
      });
    },
  });

  useEffect(() => {
    if (!enabled) {
      wasEnabled = false;
      return;
    }
    if (!wasEnabled) scheduler.enable();
    wasEnabled = true;

    let interval: ReturnType<typeof setInterval> | null = null;

    const tick = async () => {
      if (document.visibilityState === "hidden" || navigator.onLine === false) return;
      const pick = scheduler.next(tasksRef.current, allTasksRef.current, Date.now());
      if (!pick) return;

      scheduler.start(pick, Date.now());
      setAnalyzingId(pick.task.id);
      try {
        const { data } = await analyzeTask({ variables: { taskId: pick.task.id, locale } });
        scheduler.finish(data?.analyzeTask ? "success" : "failure", Date.now());
      } catch (err) {
        scheduler.finish(classifyAnalysisError(err), Date.now());
      } finally {
        setAnalyzingId((current) => (current === pick.task.id ? null : current));
      }
    };

    // No timer at all in a hidden tab — a background tab must not keep waking up
    const sync = () => {
      const visible = document.visibilityState !== "hidden";
      if (visible && !interval) {
        interval = setInterval(tick, TICK_MS);
      } else if (!visible && interval) {
        clearInterval(interval);
        interval = null;
      }
    };
    sync();
    document.addEventListener("visibilitychange", sync);

    return () => {
      document.removeEventListener("visibilitychange", sync);
      if (interval) clearInterval(interval);
    };
  }, [enabled, analyzeTask, locale]);

  return analyzingId;
}
