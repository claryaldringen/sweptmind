import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from "react";
import { compareFutureTasks, isFutureTask } from "@/domain/services/task-visibility";
import { useToday } from "@/hooks/use-today";

interface VisibilityTask {
  id: string;
  isCompleted: boolean;
  dueDate: string | null;
  reminderAt: string | null;
  recurrence?: string | null;
  blockedByTaskId?: string | null;
  blockedByTaskIsCompleted?: boolean | null;
}

interface DepartureAnimationResult<T extends VisibilityTask> {
  activeTasks: T[];
  futureTasks: T[];
  completedTasks: T[];
  departingIds: Set<string>;
  /** Active tasks plus any currently-departing tasks in original order. */
  activeWithDeparting: T[];
  listRef: React.RefObject<HTMLDivElement | null>;
  futureSectionRef: React.RefObject<HTMLDivElement | null>;
}

export function useDepartureAnimation<T extends VisibilityTask>(
  tasks: T[],
): DepartureAnimationResult<T> {
  // The local date; re-renders at midnight so tasks due today leave "Future" on time
  const today = useToday();
  const { activeTasks, futureTasks, completedTasks } = useMemo(() => {
    const active: T[] = [];
    const future: T[] = [];
    const completed: T[] = [];
    for (const t of tasks) {
      if (t.isCompleted) completed.push(t);
      else if (isFutureTask(t, today)) future.push(t);
      else active.push(t);
    }
    future.sort(compareFutureTasks);
    return { activeTasks: active, futureTasks: future, completedTasks: completed };
  }, [tasks, today]);

  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  // Detect tasks departing to "Future" using state-during-render pattern
  const [departingIds, setDepartingIds] = useState<Set<string>>(new Set());
  const [prevActiveIds, setPrevActiveIds] = useState<Set<string>>(() => new Set());
  const currentActiveSet = useMemo(() => new Set(activeTasks.map((t) => t.id)), [activeTasks]);

  // React allows conditional setState during render for derived state (getDerivedStateFromProps pattern)
  const activeIdsChanged =
    prevActiveIds.size !== currentActiveSet.size ||
    [...prevActiveIds].some((id) => !currentActiveSet.has(id));

  if (activeIdsChanged) {
    const departures: string[] = [];
    for (const id of prevActiveIds) {
      if (!currentActiveSet.has(id) && !departingIds.has(id)) {
        const task = taskMap.get(id);
        if (task && isFutureTask(task, today)) departures.push(id);
      }
    }
    setPrevActiveIds(currentActiveSet);
    if (departures.length > 0) {
      setDepartingIds((prev) => {
        const next = new Set(prev);
        for (const id of departures) next.add(id);
        return next;
      });
    }
  }

  // Clear departing IDs after animation
  const clearDeparting = useCallback(() => setDepartingIds(new Set()), []);
  useEffect(() => {
    if (departingIds.size > 0) {
      const timer = setTimeout(clearDeparting, 750);
      return () => clearTimeout(timer);
    }
  }, [departingIds, clearDeparting]);

  const activeWithDeparting = useMemo(() => {
    if (departingIds.size === 0) return activeTasks;
    return tasks.filter(
      (t) => (!t.isCompleted && !isFutureTask(t, today)) || departingIds.has(t.id),
    );
  }, [tasks, activeTasks, departingIds, today]);

  const listRef = useRef<HTMLDivElement>(null);
  const futureSectionRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (departingIds.size === 0 || !futureSectionRef.current || !listRef.current) return;
    const targetY = futureSectionRef.current.getBoundingClientRect().top;
    for (const id of departingIds) {
      const el = listRef.current.querySelector<HTMLElement>(`[data-departing="${id}"]`);
      if (el) {
        const dist = targetY - el.getBoundingClientRect().top;
        el.style.setProperty("--fly-distance", `${dist}px`);
      }
    }
  }, [departingIds]);

  return {
    activeTasks,
    futureTasks,
    completedTasks,
    departingIds,
    activeWithDeparting,
    listRef,
    futureSectionRef,
  };
}
