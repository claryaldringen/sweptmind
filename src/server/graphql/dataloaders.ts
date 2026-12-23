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

    stepsByTaskId: new DataLoader(async (taskIds) => {
      const map = await repos.step.findByTaskIds([...taskIds]);
      return taskIds.map((id) => map.get(id) ?? []);
    }),

    tagsByTaskId: new DataLoader(async (taskIds) => {
      const map = await repos.tag.findByTaskIds([...taskIds]);
      return taskIds.map((id) => map.get(id) ?? []);
    }),

    taskCountByTagId: new DataLoader(async (tagIds) => {
      const map = await repos.tag.countTasksByTags([...tagIds]);
      return tagIds.map((id) => map.get(id) ?? 0);
    }),

    taskCountByListId: new DataLoader(async (listIds) => {
      const map = await repos.task.countActiveByListIds([...listIds]);
      return listIds.map((id) => map.get(id) ?? 0);
    }),

    visibleTaskCountByListId: new DataLoader(async (listIds) => {
      const today = new Date().toISOString().slice(0, 10);
      const map = await repos.task.countVisibleByListIds([...listIds], today);
      return listIds.map((id) => map.get(id) ?? 0);
    }),

    dependentTaskCountByTaskId: new DataLoader(async (taskIds) => {
      const map = await repos.task.countDependentByTaskIds([...taskIds]);
      return taskIds.map((id) => map.get(id) ?? 0);
    }),

    attachmentsByTaskId: new DataLoader(async (taskIds) => {
      const map = await repos.attachment.findByTaskIds([...taskIds]);
      return taskIds.map((id) => map.get(id) ?? []);
    }),

    aiAnalysisByTaskId: new DataLoader(async (taskIds) => {
      const map = await repos.aiAnalysis.findByTaskIds([...taskIds]);
      return taskIds.map((id) => map.get(id) ?? null);
    }),

    calendarSyncByTaskId: new DataLoader(async (taskIds) => {
      const map = await repos.calendarSync.findByTaskIds([...taskIds]);
      return taskIds.map((id) => map.get(id) ?? null);
    }),

    sharedTasksBySourceTaskId: new DataLoader(async (taskIds) => {
      const map = await repos.sharedTask.findBySourceTaskIds([...taskIds]);
      return taskIds.map((id) => map.get(id) ?? []);
    }),

    sharedTaskByTargetTaskId: new DataLoader(async (taskIds) => {
      const map = await repos.sharedTask.findByTargetTaskIds([...taskIds]);
      return taskIds.map((id) => map.get(id));
    }),
  };
}
