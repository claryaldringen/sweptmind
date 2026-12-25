"use client";

import {
  createContext,
  useContext,
  useMemo,
  useEffect,
  useState,
  useCallback,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { gql } from "@apollo/client";
import { useQuery, useApolloClient } from "@apollo/client/react";
import { createLiveEntityList } from "@/lib/apollo/live-entities";
import { useCacheReady, useSyncState } from "@/lib/apollo/provider";
import { createRefetchThrottle } from "@/lib/apollo/refetch-throttle";
import { detectTimeConflicts } from "@/lib/time-conflicts";
import type { TaskStep, TaskTag, TaskLocationInfo as TaskLocation } from "@/components/tasks/types";

// Re-export shared sub-types so existing consumers don't break
export type { TaskStep, TaskTag };
export type { TaskLocationInfo as TaskLocation } from "@/components/tasks/types";

// ---------------------------------------------------------------------------
// Shared task fields fragment
// ---------------------------------------------------------------------------

export const APP_TASK_FIELDS = gql`
  fragment AppTaskFields on Task {
    id
    listId
    locationId
    locationRadius
    title
    notes
    isCompleted
    completedAt
    dueDate
    dueDateEnd
    reminderAt
    recurrence
    deviceContext
    sortOrder
    createdAt
    steps {
      id
      taskId
      title
      isCompleted
      sortOrder
    }
    tags {
      id
      name
      color
    }
    location {
      id
      name
      latitude
      longitude
      radius
    }
    list {
      id
      name
    }
    blockedByTaskId
    blockedByTask {
      id
      title
    }
    blockedByTaskIsCompleted
    dependentTaskCount
    attachments {
      id
      taskId
      fileName
      fileSize
      mimeType
      createdAt
    }
    aiAnalysis {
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
    isGoogleCalendarEvent
    isSharedTo
    isSharedFrom
    shareCompletionMode
    shareCompletionAction
    shareCompletionListId
    forceCalendarSync
    skipMissedRecurrence
  }
`;

// ---------------------------------------------------------------------------
// Phase 1: App metadata + active tasks (all non-completed)
// ---------------------------------------------------------------------------

export const GET_APP_DATA = gql`
  ${APP_TASK_FIELDS}
  query GetAppData {
    lists {
      id
      name
      icon
      themeColor
      isDefault
      sortOrder
      groupId
      locationId
      locationRadius
      deviceContext
      taskCount
      visibleTaskCount
      location {
        id
        name
        latitude
        longitude
        radius
      }
    }
    activeTasks {
      ...AppTaskFields
    }
    tags {
      id
      name
      color
      taskCount
      lastUsedAt
      deviceContext
      locationId
      locationRadius
      location {
        id
        name
        latitude
        longitude
        radius
      }
    }
    locations {
      id
      name
      latitude
      longitude
      radius
      address
    }
  }
`;

// ---------------------------------------------------------------------------
// Phase 2: Completed tasks (loaded in background, paginated)
// ---------------------------------------------------------------------------

const GET_COMPLETED_TASKS = gql`
  ${APP_TASK_FIELDS}
  query GetCompletedTasks($limit: Int!, $offset: Int) {
    completedTasks(limit: $limit, offset: $offset) {
      tasks {
        ...AppTaskFields
      }
      hasMore
    }
  }
`;

/** Reads one task out of the cache, with the task entity as the root (see live-entities) */
const CACHED_TASK = gql`
  ${APP_TASK_FIELDS}
  query CachedTask {
    ...AppTaskFields
  }
`;

const COMPLETED_PAGE_SIZE = 10;

/** Returning to the tab refetches the app data at most this often */
const FOCUS_REFETCH_INTERVAL_MS = 60_000;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ListLocationInfo {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radius: number;
}

export interface ListItem {
  id: string;
  name: string;
  icon: string | null;
  themeColor: string | null;
  isDefault: boolean;
  sortOrder: number;
  groupId: string | null;
  locationId: string | null;
  locationRadius: number | null;
  location: ListLocationInfo | null;
  deviceContext: string | null;
  taskCount: number;
  visibleTaskCount: number;
}

export interface TaskAttachment {
  id: string;
  taskId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  createdAt: string;
}

export interface AppTask {
  id: string;
  listId: string;
  locationId: string | null;
  locationRadius: number | null;
  title: string;
  notes: string | null;
  isCompleted: boolean;
  completedAt: string | null;
  dueDate: string | null;
  dueDateEnd: string | null;
  reminderAt: string | null;
  recurrence: string | null;
  deviceContext: string | null;
  sortOrder: number;
  createdAt: string;
  steps: TaskStep[];
  tags: TaskTag[];
  location: TaskLocation | null;
  list: { id: string; name: string } | null;
  blockedByTaskId: string | null;
  blockedByTask: { id: string; title: string } | null;
  blockedByTaskIsCompleted: boolean | null;
  dependentTaskCount: number;
  attachments: TaskAttachment[];
  aiAnalysis: {
    id: string;
    taskId: string;
    isActionable: boolean;
    suggestion: string | null;
    suggestedTitle: string | null;
    projectName: string | null;
    decomposition: { title: string; listName: string | null; dependsOn: number | null }[] | null;
    duplicateTaskId: string | null;
    callIntent: { name: string; reason: string | null } | null;
    shoppingDistribution:
      | {
          stepId: string | null;
          stepTitle: string;
          suggestions: {
            action: string;
            target: string;
            targetId: string | null;
            confidence: number;
            reason: string;
          }[];
        }[]
      | null;
    analyzedTitle: string;
  } | null;
  isGoogleCalendarEvent?: boolean;
  isSharedTo?: boolean;
  isSharedFrom?: boolean;
  shareCompletionMode?: string | null;
  shareCompletionAction?: string | null;
  shareCompletionListId?: string | null;
}

export interface TagItem {
  id: string;
  name: string;
  color: string;
  taskCount: number;
  /** ISO čas posledního přiřazení k úkolu; null = štítek se ještě nepoužil. */
  lastUsedAt: string | null;
  deviceContext: string | null;
  locationId: string | null;
  locationRadius: number | null;
  location: ListLocationInfo | null;
}

export interface LocationItem {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radius: number;
  address: string | null;
}

export interface GetAppDataResult {
  lists: ListItem[];
  activeTasks: AppTask[];
  tags: TagItem[];
  locations: LocationItem[];
}

interface GetCompletedTasksResult {
  completedTasks: {
    tasks: AppTask[];
    hasMore: boolean;
  };
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

interface AppDataContextValue {
  lists: ListItem[];
  allTasks: AppTask[];
  tags: TagItem[];
  locations: LocationItem[];
  loading: boolean;
  /** True once initial completed tasks have been loaded */
  completedTasksLoaded: boolean;
  hasMoreCompleted: boolean;
  fetchMoreCompleted: () => void;
  refetch: () => void;
  /** Set of task IDs that have time conflicts */
  conflictingTaskIds: Set<string>;
}

const AppDataContext = createContext<AppDataContextValue | null>(null);

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function AppDataProvider({ children }: { children: ReactNode }) {
  // The persisted cache comes back from IndexedDB asynchronously. The query waits
  // for it, so it starts from the cached data instead of an empty cache.
  const cacheReady = useCacheReady();

  // Phase 1: metadata + active tasks (all non-completed)
  // cache-and-network: show cached data instantly + always fetch fresh from server.
  // nextFetchPolicy → cache-first after initial fetch so optimistic updates aren't
  // overwritten by background refetches (the original reason cache-first was chosen).
  const {
    data: appData,
    loading: appLoading,
    refetch: refetchAppData,
  } = useQuery<GetAppDataResult>(GET_APP_DATA, {
    fetchPolicy: "cache-and-network",
    nextFetchPolicy: "cache-first",
    skip: !cacheReady,
  });

  // Phase 2: completed tasks (loaded after phase 1, paginated)
  const apolloClient = useApolloClient();
  // The pages are loaded outside a watched query. `loadedCompleted` says which tasks were
  // loaded and in what order; what is shown is read from the cache (`completedTasks`),
  // so a completed task edited, deleted or un-completed changes here at once.
  const [loadedCompleted, setCompletedTasks] = useState<AppTask[]>([]);
  const liveCompleted = useMemo(
    () => createLiveEntityList(apolloClient.cache, "Task", CACHED_TASK, loadedCompleted),
    [apolloClient, loadedCompleted],
  );
  const completedTasks = useSyncExternalStore(
    liveCompleted.subscribe,
    liveCompleted.getSnapshot,
    liveCompleted.getSnapshot,
  );
  const [hasMoreCompleted, setHasMoreCompleted] = useState(true);
  const [completedLoaded, setCompletedLoaded] = useState(false);
  const completedLoadingRef = useRef(false);
  const completedCountRef = useRef(0);
  useEffect(() => {
    completedCountRef.current = loadedCompleted.length;
  }, [loadedCompleted.length]);

  const [focusThrottle] = useState(() => createRefetchThrottle(FOCUS_REFETCH_INTERVAL_MS));

  // The initial fetch counts: coming back to the tab right after it must not fetch again
  useEffect(() => {
    if (cacheReady) focusThrottle.mark();
  }, [cacheReady, focusThrottle]);

  // While offline changes wait to be sent, a refetch would paint the server state
  // without them. The replay ends with its own refetch of all active queries.
  const { pendingCount, syncState } = useSyncState();
  const hasPendingChanges = pendingCount > 0;

  /** Refetches phase 1, then drops cache entities of tasks that left the active set. */
  const refreshAppData = useCallback(async () => {
    if (hasPendingChanges) return;
    focusThrottle.mark();
    try {
      await refetchAppData();
      apolloClient.cache.gc();
    } catch {
      // Offline or server error – the cached data stays
    }
  }, [apolloClient, focusThrottle, hasPendingChanges, refetchAppData]);

  /**
   * Loads completed tasks from `offset`. With `replace` the loaded tasks are
   * swapped for the result when it arrives (they stay on screen meanwhile).
   */
  const loadCompletedTasks = useCallback(
    async (offset: number, limit = COMPLETED_PAGE_SIZE, replace = false) => {
      if (completedLoadingRef.current) return;
      completedLoadingRef.current = true;
      try {
        const result = await apolloClient.query<GetCompletedTasksResult>({
          query: GET_COMPLETED_TASKS,
          variables: { limit, offset },
          fetchPolicy: "network-only",
        });
        const { data } = result;
        if (!data) return;
        setCompletedTasks((prev) => {
          if (replace) return data.completedTasks.tasks;
          const existingIds = new Set(prev.map((t) => t.id));
          const newTasks = data.completedTasks.tasks.filter((t) => !existingIds.has(t.id));
          return [...prev, ...newTasks];
        });
        setHasMoreCompleted(data.completedTasks.hasMore);
        setCompletedLoaded(true);
      } finally {
        completedLoadingRef.current = false;
      }
    },
    [apolloClient],
  );

  // Sequential loading: phase 1 → phase 2
  useEffect(() => {
    if (appData && !completedLoaded) {
      loadCompletedTasks(0);
    }
  }, [appData, completedLoaded, loadCompletedTasks]);

  // Fetch more completed tasks (for infinite scroll). The next page starts after the
  // loaded tasks that are still completed: one deleted or un-completed since is no longer
  // in the server's list, and counting it would skip a task. (Starting too early is
  // harmless – tasks already loaded are not added twice.)
  const stillCompletedCount = useMemo(
    () => completedTasks.filter((t) => t.isCompleted).length,
    [completedTasks],
  );
  const fetchMoreCompleted = useCallback(() => {
    if (!hasMoreCompleted) return;
    loadCompletedTasks(stillCompletedCount);
  }, [hasMoreCompleted, stillCompletedCount, loadCompletedTasks]);

  // Merge active + completed into a single array
  const allTasks = useMemo(() => {
    const active = appData?.activeTasks ?? [];
    if (completedTasks.length === 0) return active;

    const seen = new Set<string>();
    const result: AppTask[] = [];
    for (const task of active) {
      if (!seen.has(task.id)) {
        seen.add(task.id);
        result.push(task);
      }
    }
    for (const task of completedTasks) {
      if (!seen.has(task.id)) {
        seen.add(task.id);
        result.push(task);
      }
    }
    return result;
  }, [appData?.activeTasks, completedTasks]);

  // Explicit refresh: the completed pages loaded so far are refreshed in one
  // request and stay visible until it returns – no drop and page-by-page reload.
  const refetch = useCallback(() => {
    void refreshAppData();
    const loadedCount = Math.max(COMPLETED_PAGE_SIZE, completedCountRef.current);
    loadCompletedTasks(0, loadedCount, true).catch(() => {
      // Offline – keep what is loaded
    });
  }, [refreshAppData, loadCompletedTasks]);

  // The replay of offline changes ends with a refetch of the active set, which no longer
  // has the tasks completed offline. Reload the completed pages too, or those tasks would
  // be in neither and vanish from "Completed" until the next reload.
  const previousSyncState = useRef(syncState);
  useEffect(() => {
    const replayFinished = previousSyncState.current === "syncing" && syncState === "idle";
    previousSyncState.current = syncState;
    if (!replayFinished || !completedLoaded) return;
    const loadedCount = Math.max(COMPLETED_PAGE_SIZE, completedCountRef.current);
    loadCompletedTasks(0, loadedCount, true).catch(() => {
      // Offline again – keep what is loaded
    });
  }, [syncState, completedLoaded, loadCompletedTasks]);

  // Refetch when user returns to the tab (replaces cache-and-network background fetches),
  // throttled: switching tabs back and forth must not reload everything each time
  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === "visible" && cacheReady && focusThrottle.shouldRun()) {
        void refreshAppData();
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [cacheReady, focusThrottle, refreshAppData]);

  const conflictingTaskIds = useMemo(() => detectTimeConflicts(allTasks), [allTasks]);

  const value = useMemo(
    () => ({
      lists: appData?.lists ?? [],
      allTasks,
      tags: appData?.tags ?? [],
      locations: appData?.locations ?? [],
      loading: !cacheReady || (appLoading && !appData),
      completedTasksLoaded: completedLoaded,
      hasMoreCompleted,
      fetchMoreCompleted,
      refetch,
      conflictingTaskIds,
    }),
    [
      appData,
      allTasks,
      cacheReady,
      appLoading,
      completedLoaded,
      hasMoreCompleted,
      fetchMoreCompleted,
      refetch,
      conflictingTaskIds,
    ],
  );

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

export function useAppData(): AppDataContextValue {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error("useAppData must be used within AppDataProvider");
  return ctx;
}

/** Backward-compatible hook — returns lists with server-computed task counts. */
export function useLists() {
  const { lists, loading, refetch } = useAppData();

  const listsWithCounts = useMemo(
    () =>
      lists.map((list) => ({
        ...list,
        taskCount: list.taskCount,
        visibleTaskCount: list.visibleTaskCount,
      })),
    [lists],
  );

  return { lists: listsWithCounts, loading, refetch };
}
