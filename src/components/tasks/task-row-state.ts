import type { Task } from "./types";

/**
 * Everything outside a task that decides how its row looks. Collected once per list
 * (TaskRowsProvider) instead of once per row.
 */
export interface TaskRowEnv {
  /** Task open in the detail panel (`?task=`) */
  activeTaskId: string | null;
  selectedIds: ReadonlySet<string>;
  /** The selected ids joined by "," — lets a selected row subscribe to the whole selection */
  selectionKey: string;
  /** Keyboard focus is in the task list (as opposed to the sidebar or steps) */
  tasksHaveFocus: boolean;
  conflictingTaskIds: ReadonlySet<string>;
  isNearby: (latitude: number, longitude: number, radiusKm?: number) => boolean;
  /** List id → the device its tasks belong to */
  listDeviceContexts: ReadonlyMap<string, string | null>;
  isDesktop: boolean;
}

/** What a row needs to know about itself, as a bit mask — see TaskRowFlags. */
export const TaskRowFlag = {
  /** Open in the detail panel */
  Active: 1,
  Selected: 2,
  /** Title is edited in place (desktop, open in the panel, no multi-selection) */
  InlineEdit: 4,
  /** Highlighted (active or selected) while the list has keyboard focus */
  Focused: 8,
  Conflicting: 16,
  Nearby: 32,
} as const;

export type TaskRowFlags = number;

const NO_ENV_ISNEARBY = () => false;

export const EMPTY_TASK_ROW_ENV: TaskRowEnv = {
  activeTaskId: null,
  selectedIds: new Set(),
  selectionKey: "",
  tasksHaveFocus: true,
  conflictingTaskIds: new Set(),
  isNearby: NO_ENV_ISNEARBY,
  listDeviceContexts: new Map(),
  isDesktop: false,
};

/**
 * The row's own slice of the environment. A number on purpose: a row subscribes to it
 * and re-renders only when the value differs, so clicking one task re-renders two rows
 * (the previously active one and the new one), not the whole list.
 */
export function selectTaskRowFlags(env: TaskRowEnv, task: Task): TaskRowFlags {
  const isActive = env.activeTaskId === task.id;
  const isSelected = env.selectedIds.has(task.id);
  let flags = 0;
  if (isActive) flags |= TaskRowFlag.Active;
  if (isSelected) flags |= TaskRowFlag.Selected;
  if (isActive && env.isDesktop && env.selectedIds.size < 2) flags |= TaskRowFlag.InlineEdit;
  if ((isActive || isSelected) && env.tasksHaveFocus) flags |= TaskRowFlag.Focused;
  if (env.conflictingTaskIds.has(task.id)) flags |= TaskRowFlag.Conflicting;
  if (
    task.location &&
    env.isNearby(
      task.location.latitude,
      task.location.longitude,
      task.locationRadius ?? task.location.radius,
    )
  ) {
    flags |= TaskRowFlag.Nearby;
  }
  return flags;
}

/** Device context of the task's list ("phone" / "computer"), null when it has none. */
export function selectListDeviceContext(env: TaskRowEnv, task: Task): string | null {
  return (task.list && env.listDeviceContexts.get(task.list.id)) ?? null;
}

/**
 * For a selected task the whole selection (as its key), for any other task "". Used by
 * drag and drop: dragging one selected task moves all of them, so a selected row has to
 * follow the selection — an unselected one does not.
 */
export function selectSelectionKey(env: TaskRowEnv, taskId: string): string {
  return env.selectedIds.has(taskId) ? env.selectionKey : "";
}

export interface TaskRowStore {
  getEnv(): TaskRowEnv;
  setEnv(env: TaskRowEnv): void;
  subscribe(listener: () => void): () => void;
}

/** Holds the current environment and tells the rows when it was replaced. */
export function createTaskRowStore(initial: TaskRowEnv): TaskRowStore {
  let env = initial;
  const listeners = new Set<() => void>();
  return {
    getEnv: () => env,
    setEnv(next) {
      if (next === env) return;
      env = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
