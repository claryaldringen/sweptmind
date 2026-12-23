import DataLoader from "dataloader";
import type { List } from "@/domain/entities/list";
import type { Location } from "@/domain/entities/location";
import type { Step, Task } from "@/domain/entities/task";
import type { Tag } from "@/domain/entities/tag";
import type { TaskAttachment } from "@/domain/entities/task-attachment";
import type { TaskAiAnalysis } from "@/domain/entities/task-ai-analysis";
import type { CalendarSync } from "@/domain/entities/calendar-sync";
import type { SharedTask } from "@/domain/entities/shared-task";
import type { Repos } from "@/infrastructure/container";
import { localToday } from "@/domain/services/task-notifications";

export interface DataLoaders {
  listById: DataLoader<string, List | undefined>;
  locationById: DataLoader<string, Location | undefined>;
  /** A task of the signed-in user by id (others resolve to undefined). */
  taskById: DataLoader<string, Task | undefined>;
  stepsByTaskId: DataLoader<string, Step[]>;
  tagsByTaskId: DataLoader<string, Tag[]>;
  taskCountByListId: DataLoader<string, number>;
  taskCountByTagId: DataLoader<string, number>;
  visibleTaskCountByListId: DataLoader<string, number>;
  dependentTaskCountByTaskId: DataLoader<string, number>;
  attachmentsByTaskId: DataLoader<string, TaskAttachment[]>;
  aiAnalysisByTaskId: DataLoader<string, TaskAiAnalysis | null>;
  calendarSyncByTaskId: DataLoader<string, CalendarSync | null>;
  sharedTasksBySourceTaskId: DataLoader<string, SharedTask[]>;
  sharedTaskByTargetTaskId: DataLoader<string, SharedTask | undefined>;
}

export function createDataLoaders(repos: Repos, userId: string): DataLoaders {
  // Defence in depth: everything hanging off a task (steps, tags, attachments, …) is loaded
  // only for tasks the caller owns. A task of another user that reaches a resolver by mistake
  // resolves to nothing instead of leaking its owner's data.
  const taskOwnedByUser = new DataLoader<string, boolean>(async (taskIds) => {
    const owned = await repos.taskOwnership.findOwnedIds([...taskIds], userId);
    return taskIds.map((id) => owned.has(id));
  });

  /** Runs `load` for the caller's own tasks only; the rest get `empty`. */
  function ownedTasksLoader<V>(
    load: (taskIds: string[]) => Promise<Map<string, V>>,
    empty: () => V,
  ): DataLoader<string, V> {
    return new DataLoader(async (taskIds) => {
      const owned = await Promise.all(taskIds.map((id) => taskOwnedByUser.load(id)));
      const ownedIds = taskIds.filter((_, index) => owned[index]);
      const map = ownedIds.length > 0 ? await load(ownedIds) : new Map<string, V>();
      return taskIds.map((id, index) => (owned[index] ? (map.get(id) ?? empty()) : empty()));
    });
  }

  return {
    listById: new DataLoader(async (ids) => {
      const lists = await repos.list.findByIds([...ids], userId);
      const map = new Map(lists.map((l) => [l.id, l]));
      return ids.map((id) => map.get(id));
    }),

    locationById: new DataLoader(async (ids) => {
      const locations = await repos.location.findByIds([...ids], userId);
      const map = new Map(locations.map((l) => [l.id, l]));
      return ids.map((id) => map.get(id));
    }),

    taskById: new DataLoader(async (ids) => {
      const tasks = await repos.task.findByIds([...ids], userId);
      const map = new Map(tasks.map((t) => [t.id, t]));
      return ids.map((id) => map.get(id));
    }),

    stepsByTaskId: ownedTasksLoader<Step[]>(
      (taskIds) => repos.step.findByTaskIds(taskIds),
      () => [],
    ),

    tagsByTaskId: ownedTasksLoader<Tag[]>(
      (taskIds) => repos.tag.findByTaskIds(taskIds),
      () => [],
    ),

    taskCountByTagId: new DataLoader(async (tagIds) => {
      const map = await repos.tag.countTasksByTags([...tagIds]);
      return tagIds.map((id) => map.get(id) ?? 0);
    }),

    taskCountByListId: new DataLoader(async (listIds) => {
      const map = await repos.task.countActiveByListIds([...listIds], userId);
      return listIds.map((id) => map.get(id) ?? 0);
    }),

    visibleTaskCountByListId: new DataLoader(async (listIds) => {
      // "Today" is the user's local date, as on the client — the server runs in UTC
      const timeZone = await repos.user.getTimeZone(userId).catch(() => null);
      const today = localToday(timeZone);
      const map = await repos.task.countVisibleByListIds([...listIds], today);
      return listIds.map((id) => map.get(id) ?? 0);
    }),

    dependentTaskCountByTaskId: new DataLoader(async (taskIds) => {
      const map = await repos.task.countDependentByTaskIds([...taskIds]);
      return taskIds.map((id) => map.get(id) ?? 0);
    }),

    attachmentsByTaskId: ownedTasksLoader<TaskAttachment[]>(
      (taskIds) => repos.attachment.findByTaskIds(taskIds),
      () => [],
    ),

    aiAnalysisByTaskId: ownedTasksLoader<TaskAiAnalysis | null>(
      (taskIds) => repos.aiAnalysis.findByTaskIds(taskIds),
      () => null,
    ),

    calendarSyncByTaskId: ownedTasksLoader<CalendarSync | null>(
      (taskIds) => repos.calendarSync.findByTaskIds(taskIds),
      () => null,
    ),

    sharedTasksBySourceTaskId: ownedTasksLoader<SharedTask[]>(
      (taskIds) => repos.sharedTask.findBySourceTaskIds(taskIds),
      () => [],
    ),

    sharedTaskByTargetTaskId: ownedTasksLoader<SharedTask | undefined>(
      (taskIds) => repos.sharedTask.findByTargetTaskIds(taskIds),
      () => undefined,
    ),
  };
}
