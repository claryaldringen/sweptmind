"use client";

import { useState, useMemo } from "react";
import { AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import { TaskItem } from "./task-item";
import { TaskListScope } from "./task-list-scope";
import { useTranslations } from "@/lib/i18n";
import { useDepartureAnimation } from "@/hooks/use-departure-animation";
import { useTaskAnalysis } from "@/hooks/use-task-analysis";
import { useIsPremium } from "@/hooks/use-is-premium";
import { useAppData } from "@/components/providers/app-data-provider";
import type { Task } from "./types";

interface TaskListProps {
  tasks: Task[];
  showListName?: boolean;
  showCompleted?: boolean;
}

/**
 * Selection and the shared row machinery wrap the rows from outside, so that the rows
 * component below can read them — and so that a change in either does not re-render it.
 */
export function TaskList(props: TaskListProps) {
  const { tasks } = props;
  const taskIds = useMemo(() => tasks.map((t) => t.id), [tasks]);
  return (
    <TaskListScope taskIds={taskIds}>
      <TaskListRows {...props} />
    </TaskListScope>
  );
}

function TaskListRows({ tasks, showListName = false, showCompleted = true }: TaskListProps) {
  const { t } = useTranslations();
  const { isPremium, aiEnabled } = useIsPremium();
  const { allTasks, conflictingTaskIds } = useAppData();
  // One task at a time is analysed; each row gets a boolean, so only that row re-renders
  const analyzingId = useTaskAnalysis(tasks, isPremium && aiEnabled, allTasks);
  const {
    futureTasks,
    completedTasks,
    departingIds,
    activeWithDeparting,
    listRef,
    futureSectionRef,
  } = useDepartureAnimation(tasks);
  const [futureOpen, setFutureOpen] = useState(false);
  const [completedOpen, setCompletedOpen] = useState(false);

  return (
    <div ref={listRef} className="flex-1 overflow-auto">
      <ul className="space-y-0.5">
        {activeWithDeparting.map((task) =>
          departingIds.has(task.id) ? (
            <li key={task.id} data-departing={task.id} className="animate-fly-to-future">
              <TaskItem
                task={task}
                showListName={showListName}
                isAnalyzing={analyzingId === task.id}
              />
            </li>
          ) : (
            <li key={task.id}>
              <TaskItem
                task={task}
                showListName={showListName}
                isAnalyzing={analyzingId === task.id}
              />
            </li>
          ),
        )}
      </ul>
      {futureTasks.length > 0 && (
        <div ref={futureSectionRef} className="mt-4">
          {(() => {
            const futureHasConflict = futureTasks.some((task) => conflictingTaskIds.has(task.id));
            return (
              <button
                onClick={() => setFutureOpen(!futureOpen)}
                className={`flex w-full items-center gap-1 px-4 py-2 text-xs font-medium ${futureHasConflict ? "text-red-500" : "text-muted-foreground"}`}
              >
                {futureOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                {t("tasks.future", { count: futureTasks.length })}
                {futureHasConflict && <AlertTriangle className="h-3.5 w-3.5" />}
              </button>
            );
          })()}
          {futureOpen && (
            <ul className="space-y-0.5">
              {futureTasks.map((task) => (
                <li key={task.id}>
                  <TaskItem
                    task={task}
                    showListName={showListName}
                    isAnalyzing={analyzingId === task.id}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {showCompleted && completedTasks.length > 0 && (
        <div className="mt-4">
          <button
            onClick={() => setCompletedOpen(!completedOpen)}
            className="text-muted-foreground flex w-full items-center gap-1 px-4 py-2 text-xs font-medium"
          >
            {completedOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            {t("tasks.completed", { count: completedTasks.length })}
          </button>
          {completedOpen && (
            <ul className="space-y-0.5">
              {completedTasks.map((task) => (
                <li key={task.id}>
                  <TaskItem
                    task={task}
                    showListName={showListName}
                    isAnalyzing={analyzingId === task.id}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
