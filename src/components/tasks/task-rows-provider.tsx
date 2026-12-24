"use client";

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { gql } from "@apollo/client";
import { useApolloClient, useMutation } from "@apollo/client/react";
import { useRouter, useSearchParams } from "next/navigation";
import { addDays, format } from "date-fns";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useIsPremium } from "@/hooks/use-is-premium";
import { useToday } from "@/hooks/use-today";
import { getFocusArea, setFocusArea, subscribeFocusArea } from "@/lib/focus-area";
import { useNearby } from "@/components/providers/nearby-provider";
import { useTaskSelectionOptional } from "@/components/providers/task-selection-provider";
import {
  useAppData,
  GET_APP_DATA,
  APP_TASK_FIELDS,
  type GetAppDataResult,
} from "@/components/providers/app-data-provider";
import {
  TOGGLE_TASK_COMPLETED as TOGGLE_COMPLETED,
  DELETE_TASK,
  DELETE_TASKS,
} from "@/graphql/shared/task-mutations";
import { ensureInActiveTasks } from "@/lib/apollo/optimistic-fields";
import { DeleteTaskDialog, useBulkDeleteWithCalendarChoice } from "./delete-task-dialog";
import {
  createTaskRowStore,
  selectListDeviceContext,
  selectSelectionKey,
  selectTaskRowFlags,
  type TaskRowEnv,
  type TaskRowFlags,
  type TaskRowStore,
} from "./task-row-state";
import type { Task } from "./types";

const UPDATE_TASK = gql`
  mutation UpdateTask($id: String!, $input: UpdateTaskInput!) {
    updateTask(id: $id, input: $input) {
      id
      title
      dueDate
      dueDateEnd
      listId
      locationId
      recurrence
      location {
        id
        name
        latitude
        longitude
        radius
      }
    }
  }
`;

const CONVERT_TASK_TO_LIST = gql`
  mutation ConvertTaskToList($taskId: String!) {
    convertTaskToList(taskId: $taskId) {
      id
      name
    }
  }
`;

const UPDATE_TASKS = gql`
  mutation UpdateTasks($ids: [String!]!, $input: BulkTaskUpdateInput!) {
    updateTasks(ids: $ids, input: $input)
  }
`;

const SET_TASKS_COMPLETED = gql`
  mutation SetTasksCompleted($ids: [String!]!, $isCompleted: Boolean!) {
    setTasksCompleted(ids: $ids, isCompleted: $isCompleted)
  }
`;

const NEW_LIST_FRAGMENT = gql`
  fragment NewList on List {
    id
    name
    icon
    themeColor
    isDefault
    sortOrder
    groupId
    taskCount
    visibleTaskCount
    locationId
    location {
      id
      name
      latitude
      longitude
      radius
    }
    deviceContext
  }
`;

const ACTIVE_TASK_FRAGMENT = { fragment: APP_TASK_FIELDS, fragmentName: "AppTaskFields" };

interface ToggleCompletedData {
  toggleTaskCompleted: {
    __typename: "Task";
    id: string;
    isCompleted: boolean;
    completedAt: string | null;
    dueDate: string | null;
    dueDateEnd: string | null;
    reminderAt: string | null;
  };
}

interface ClickModifiers {
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}

/**
 * Everything a row or its context menu can do. One object per list with a stable
 * identity — handing it to a row never causes the row to re-render.
 */
export interface TaskRowActions {
  /** Row clicked: select it and open the detail panel, or extend the selection. */
  click(taskId: string, modifiers: ClickModifiers): void;
  /** Row right-clicked: it becomes the selection unless it already is part of it. */
  selectForContextMenu(taskId: string): void;
  toggleCompleted(task: Task): void;
  updateTask(taskId: string, input: Record<string, unknown>): void;
  setDueInDays(taskId: string, daysFromNow: number): void;
  /** Opens the detail panel on the AI suggestion. */
  openAiSuggestion(taskId: string): void;
  /** Asks for confirmation, then deletes. */
  requestDelete(task: Task, onDeleted?: () => void): void;
  convertToList(task: Task): void;
  setTasksCompleted(taskIds: string[], isCompleted: boolean): void;
  moveTasksToList(taskIds: string[], listId: string): void;
  setTasksDueDate(taskIds: string[], dueDate: string): void;
  requestBulkDelete(taskIds: string[]): void;
}

interface TaskRowsContextValue {
  store: TaskRowStore;
  actions: TaskRowActions;
  isDesktop: boolean;
  today: string;
  aiEnabled: boolean;
}

const TaskRowsContext = createContext<TaskRowsContextValue | null>(null);

/**
 * Shared machinery of a list of task rows: the subscriptions that say which row is
 * open / selected / nearby / in conflict, the mutations, and the delete dialogs.
 *
 * All of this used to live in every TaskItem, so a click on one task (which changes the
 * URL and the selection) or a single edited task (which changes the app data) re-rendered
 * every row, and each row carried eight mutation hooks and a dialog. Here it exists once;
 * rows read their own slice through useTaskRow and re-render only when that slice changes.
 *
 * Must be rendered inside TaskSelectionProvider when the list supports selection.
 */
export function TaskRowsProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const client = useApolloClient();
  const taskSelection = useTaskSelectionOptional();
  const { aiEnabled } = useIsPremium();
  const { isNearby } = useNearby();
  const { conflictingTaskIds, lists } = useAppData();
  const today = useToday();
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const focusArea = useSyncExternalStore(subscribeFocusArea, getFocusArea, getFocusArea);

  const activeTaskId = searchParams.get("task");
  const selectedIds = taskSelection?.selectedIds;
  const tasksHaveFocus = focusArea === "tasks";

  // Keyed by content, so that editing a task (which hands out a new `lists` array)
  // does not look like a change to the rows
  const listContextsKey = lists.map((l) => `${l.id}:${l.deviceContext ?? ""}`).join("|");
  const listDeviceContexts = useMemo(
    () => new Map(lists.map((l) => [l.id, l.deviceContext])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see listContextsKey
    [listContextsKey],
  );

  const env = useMemo<TaskRowEnv>(
    () => ({
      activeTaskId,
      selectedIds: selectedIds ?? NO_SELECTION,
      selectionKey: selectedIds ? [...selectedIds].join(",") : "",
      tasksHaveFocus,
      conflictingTaskIds,
      isNearby,
      listDeviceContexts,
      isDesktop,
    }),
    [
      activeTaskId,
      selectedIds,
      tasksHaveFocus,
      conflictingTaskIds,
      isNearby,
      listDeviceContexts,
      isDesktop,
    ],
  );

  const [store] = useState(() => createTaskRowStore(env));
  // Layout effect: rows whose slice changed re-render before the browser paints
  useLayoutEffect(() => {
    store.setEnv(env);
  }, [store, env]);

  // What the actions need at the moment they run — read through refs, so that the
  // actions object itself never changes
  const navRef = useLatest({ searchParams, router });
  const selectionRef = useLatest(taskSelection);

  // ---- Mutations (one set per list) ----

  const [toggleCompleted] = useMutation<ToggleCompletedData>(TOGGLE_COMPLETED, {
    update(cache, { data }) {
      if (!data?.toggleTaskCompleted) return;
      const { id: completedId, isCompleted } = data.toggleTaskCompleted;
      // Un-completed from a page of completed tasks: back among the active ones
      if (!isCompleted) ensureInActiveTasks(cache, completedId, ACTIVE_TASK_FRAGMENT);
      // Update blockedByTaskIsCompleted on all tasks that depend on this one
      cache.modify({
        fields: {
          activeTasks(existing = [], { readField }) {
            for (const ref of existing) {
              if (readField("blockedByTaskId", ref) === completedId) {
                cache.modify({
                  id: (ref as { __ref: string }).__ref,
                  fields: {
                    blockedByTaskIsCompleted: () => isCompleted,
                  },
                });
              }
            }
            return existing;
          },
        },
      });
    },
  });
  const [updateTask] = useMutation(UPDATE_TASK);
  const [deleteTask] = useMutation<{ deleteTask: boolean }>(DELETE_TASK);
  const [deleteTasks] = useMutation(DELETE_TASKS);
  const [updateTasks] = useMutation(UPDATE_TASKS);
  const [setTasksCompleted] = useMutation(SET_TASKS_COMPLETED);
  const [convertTaskToList] = useMutation<{ convertTaskToList: { id: string; name: string } }>(
    CONVERT_TASK_TO_LIST,
  );

  // ---- Delete dialogs (one of each per list) ----

  const [deleteTarget, setDeleteTarget] = useState<{ task: Task; onDeleted?: () => void } | null>(
    null,
  );
  // Kept while the dialog animates out, so its text does not switch to the bulk variant
  const [lastDeleteTaskId, setLastDeleteTaskId] = useState<string | null>(null);

  const performBulkDelete = useCallback(
    (ids: string[], deleteFromCalendar: boolean) => {
      // Optimistic removal via writeQuery
      const bulkSet = new Set(ids);
      const existing = client.cache.readQuery<GetAppDataResult>({ query: GET_APP_DATA });
      if (existing) {
        const removed = existing.activeTasks.filter((t) => bulkSet.has(t.id));
        const countByList = new Map<string, number>();
        for (const t of removed) {
          countByList.set(t.listId, (countByList.get(t.listId) ?? 0) + 1);
        }
        client.cache.writeQuery({
          query: GET_APP_DATA,
          data: {
            ...existing,
            activeTasks: existing.activeTasks.filter((t) => !bulkSet.has(t.id)),
            lists: existing.lists.map((l) => {
              const n = countByList.get(l.id) ?? 0;
              return n > 0
                ? {
                    ...l,
                    taskCount: Math.max(0, l.taskCount - n),
                    visibleTaskCount: Math.max(0, l.visibleTaskCount - n),
                  }
                : l;
            }),
          },
        });
      }
      deleteTasks({ variables: { ids, deleteFromCalendar } });
      selectionRef.current?.clear();
    },
    [client, deleteTasks, selectionRef],
  );
  const { requestDelete: requestBulkDelete, dialog: bulkDeleteDialog } =
    useBulkDeleteWithCalendarChoice(performBulkDelete);

  const bulkDeleteRef = useLatest(requestBulkDelete);

  // ---- Actions ----

  const actions = useMemo<TaskRowActions>(() => {
    const { cache } = client;
    const pushParams = (params: URLSearchParams, replace = false) => {
      const url = `?${params.toString()}`;
      if (replace) navRef.current.router.replace(url, { scroll: false });
      else navRef.current.router.push(url, { scroll: false });
    };
    const currentParams = () => new URLSearchParams(navRef.current.searchParams.toString());
    const modifyTasks = (taskIds: string[], fields: Record<string, () => unknown>) => {
      for (const id of taskIds) {
        cache.modify({ id: cache.identify({ __typename: "Task", id }), fields });
      }
    };

    return {
      click(taskId, modifiers) {
        setFocusArea("tasks");
        const selection = selectionRef.current;
        if (modifiers.metaKey || modifiers.ctrlKey || modifiers.shiftKey) {
          selection?.handleClick(taskId, modifiers);
          // Close detail panel when multi-selecting
          const params = currentParams();
          if (params.has("task")) {
            params.delete("task");
            pushParams(params, true);
          }
          return;
        }
        // Single-select (sets anchor) and open detail panel
        selection?.handleClick(taskId, {});
        const params = currentParams();
        params.set("task", taskId);
        params.delete("ai");
        pushParams(params);
      },

      selectForContextMenu(taskId) {
        const selection = selectionRef.current;
        if (selection && !selection.selectedIds.has(taskId)) selection.handleClick(taskId, {});
      },

      toggleCompleted(task) {
        toggleCompleted({
          variables: { id: task.id },
          optimisticResponse: {
            toggleTaskCompleted: {
              __typename: "Task" as const,
              id: task.id,
              isCompleted: !task.isCompleted,
              completedAt: task.isCompleted ? null : new Date().toISOString(),
              dueDate: task.dueDate,
              dueDateEnd: task.dueDateEnd ?? null,
              reminderAt: task.reminderAt,
            },
          },
        });
      },

      updateTask(taskId, input) {
        updateTask({ variables: { id: taskId, input } });
      },

      setDueInDays(taskId, daysFromNow) {
        const dueDate = format(addDays(new Date(), daysFromNow), "yyyy-MM-dd");
        updateTask({ variables: { id: taskId, input: { dueDate } } });
      },

      openAiSuggestion(taskId) {
        const params = currentParams();
        params.set("task", taskId);
        params.set("ai", "1");
        pushParams(params);
      },

      requestDelete(task, onDeleted) {
        setLastDeleteTaskId(task.id);
        setDeleteTarget({ task, onDeleted });
      },

      convertToList(task) {
        convertTaskToList({
          variables: { taskId: task.id },
          update(cache, { data }) {
            cache.evict({ id: cache.identify({ __typename: "Task", id: task.id }) });
            cache.gc();
            if (!data?.convertTaskToList) return;
            cache.modify({
              fields: {
                lists(existing = []) {
                  const newRef = cache.writeFragment({
                    data: {
                      __typename: "List",
                      ...data.convertTaskToList,
                      icon: null,
                      themeColor: null,
                      isDefault: false,
                      sortOrder: 0,
                      groupId: null,
                      taskCount: 0,
                      visibleTaskCount: 0,
                      locationId: null,
                      location: null,
                      deviceContext: null,
                    },
                    fragment: NEW_LIST_FRAGMENT,
                  });
                  return [...existing, newRef];
                },
              },
            });
          },
        })
          .then((res) => {
            const newList = res.data?.convertTaskToList;
            if (newList) navRef.current.router.push(`/lists/${newList.id}`);
          })
          .catch((err) => {
            console.error(err);
          });
      },

      setTasksCompleted(taskIds, isCompleted) {
        setTasksCompleted({ variables: { ids: taskIds, isCompleted } });
        modifyTasks(taskIds, {
          isCompleted: () => isCompleted,
          completedAt: () => (isCompleted ? new Date().toISOString() : null),
        });
        if (!isCompleted) {
          for (const id of taskIds) ensureInActiveTasks(cache, id, ACTIVE_TASK_FRAGMENT);
        }
        selectionRef.current?.clear();
      },

      moveTasksToList(taskIds, listId) {
        updateTasks({ variables: { ids: taskIds, input: { listId } } });
        modifyTasks(taskIds, { listId: () => listId });
        selectionRef.current?.clear();
      },

      setTasksDueDate(taskIds, dueDate) {
        updateTasks({ variables: { ids: taskIds, input: { dueDate } } });
        modifyTasks(taskIds, { dueDate: () => dueDate });
        selectionRef.current?.clear();
      },

      requestBulkDelete(taskIds) {
        void bulkDeleteRef.current(taskIds);
      },
    };
  }, [
    client,
    navRef,
    selectionRef,
    bulkDeleteRef,
    toggleCompleted,
    updateTask,
    convertTaskToList,
    setTasksCompleted,
    updateTasks,
  ]);

  const confirmDelete = (deleteFromCalendar: boolean) => {
    if (!deleteTarget) return;
    const { task, onDeleted } = deleteTarget;
    const evict = () => {
      client.cache.evict({ id: client.cache.identify({ __typename: "Task", id: task.id }) });
      client.cache.gc();
    };
    // Optimistic removal via writeQuery
    const existing = client.cache.readQuery<GetAppDataResult>({ query: GET_APP_DATA });
    if (existing) {
      client.cache.writeQuery({
        query: GET_APP_DATA,
        data: {
          ...existing,
          activeTasks: existing.activeTasks.filter((t) => t.id !== task.id),
          lists: existing.lists.map((l) =>
            l.id === task.list?.id
              ? {
                  ...l,
                  taskCount: Math.max(0, l.taskCount - 1),
                  visibleTaskCount: Math.max(0, l.visibleTaskCount - 1),
                }
              : l,
          ),
        },
      });
    }
    // Ghost task — ensure it stays removed from cache even if server delete fails
    deleteTask({ variables: { id: task.id, deleteFromCalendar }, update: evict }).catch(evict);
    // Close detail panel if it's showing this task
    if (activeTaskId === task.id) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("task");
      router.push(`?${params.toString()}`, { scroll: false });
    }
    onDeleted?.();
  };

  const value = useMemo<TaskRowsContextValue>(
    () => ({ store, actions, isDesktop, today, aiEnabled }),
    [store, actions, isDesktop, today, aiEnabled],
  );

  const deleteTaskIds = useMemo(
    () => (lastDeleteTaskId ? [lastDeleteTaskId] : []),
    [lastDeleteTaskId],
  );

  return (
    <TaskRowsContext.Provider value={value}>
      {children}
      <DeleteTaskDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        taskIds={deleteTaskIds}
        onConfirm={confirmDelete}
      />
      {bulkDeleteDialog}
    </TaskRowsContext.Provider>
  );
}

const NO_SELECTION: ReadonlySet<string> = new Set();

/** A ref that always holds the value of the last committed render. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** True inside a TaskRowsProvider. */
export function useHasTaskRows(): boolean {
  return useContext(TaskRowsContext) !== null;
}

function useTaskRows(): TaskRowsContextValue {
  const ctx = useContext(TaskRowsContext);
  if (!ctx) throw new Error("Task rows must be rendered inside TaskRowsProvider");
  return ctx;
}

export function useTaskRowActions(): TaskRowActions {
  return useTaskRows().actions;
}

export interface TaskRowView {
  flags: TaskRowFlags;
  listDeviceContext: string | null;
  isDesktop: boolean;
  today: string;
  aiEnabled: boolean;
  actions: TaskRowActions;
}

/**
 * The row's own view of the list state. `flags` and `listDeviceContext` are selected
 * per row (primitives — the row re-renders only when they differ); the rest is the same
 * for every row and changes about as often as the window is resized.
 */
export function useTaskRow(task: Task): TaskRowView {
  const { store, actions, isDesktop, today, aiEnabled } = useTaskRows();
  const getFlags = () => selectTaskRowFlags(store.getEnv(), task);
  const getListDeviceContext = () => selectListDeviceContext(store.getEnv(), task);
  const flags = useSyncExternalStore(store.subscribe, getFlags, getFlags);
  const listDeviceContext = useSyncExternalStore(
    store.subscribe,
    getListDeviceContext,
    getListDeviceContext,
  );
  return { flags, listDeviceContext, isDesktop, today, aiEnabled, actions };
}

/**
 * Ids to drag along with the task: the whole selection when the task is part of it,
 * otherwise just the task. Re-renders the caller only when that answer changes.
 */
export function useDragSelection(taskId: string): { isSelected: boolean; ids: string[] } {
  const { store } = useTaskRows();
  const getKey = () => selectSelectionKey(store.getEnv(), taskId);
  const key = useSyncExternalStore(store.subscribe, getKey, getKey);
  return useMemo(
    () => (key ? { isSelected: true, ids: key.split(",") } : { isSelected: false, ids: [taskId] }),
    [key, taskId],
  );
}
