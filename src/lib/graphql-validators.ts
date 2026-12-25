import { z } from "zod";
import { isTaskDateString } from "@/domain/services/task-date";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./validators";

const taskDate = z
  .string()
  .refine(isTaskDateString, "Expected a real date: YYYY-MM-DD or YYYY-MM-DDTHH:mm");

/**
 * A task date as the app stores it: "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" naming a real
 * calendar date. Seconds are accepted and dropped.
 */
const dateString = taskDate.transform((value) => value.slice(0, 16)).nullish();

/**
 * A reminder is a day ("YYYY-MM-DD") — it is compared with today's date as a string. The
 * CLI and MCP document a date with a time, so that is accepted and cut down to the day.
 */
const reminderDateString = taskDate.transform((value) => value.slice(0, 10)).nullish();

const deviceContextEnum = z.enum(["phone", "computer"]).nullish();

export const createTaskSchema = z.object({
  id: z.string().uuid().nullish(),
  listId: z.string().uuid(),
  title: z.string().min(1).max(500),
  notes: z.string().max(10000).nullish(),
  dueDate: dateString,
  dueDateEnd: dateString,
  locationId: z.string().uuid().nullish(),
  deviceContext: deviceContextEnum,
});

export const updateTaskSchema = z.object({
  title: z.string().min(1).max(500).nullish(),
  notes: z.string().max(10000).nullish(),
  dueDate: dateString,
  dueDateEnd: dateString,
  reminderAt: reminderDateString,
  recurrence: z.string().max(500).nullish(),
  listId: z.string().uuid().nullish(),
  locationId: z.string().uuid().nullish(),
  locationRadius: z.number().min(0.1).max(100).nullish(),
  deviceContext: deviceContextEnum,
  blockedByTaskId: z.string().uuid().nullish(),
  shareCompletionMode: z.enum(["any", "all"]).nullish(),
  shareCompletionAction: z.enum(["complete", "move"]).nullish(),
  shareCompletionListId: z.string().uuid().nullish(),
  forceCalendarSync: z.boolean().nullish(),
  skipMissedRecurrence: z.boolean().nullish(),
});

export const importTaskSchema = z.object({
  title: z.string().min(1).max(500),
  dueDate: dateString,
  notes: z.string().max(10000).nullish(),
  isCompleted: z.boolean().nullish(),
  listName: z.string().max(200).nullish(),
});

/** Caps on list arguments — one request must not carry an unbounded amount of work. */
export const MAX_BULK_TASKS = 1000;
export const MAX_REORDER_TASKS = 2000;
export const MAX_IMPORT_TASKS = 5000;
export const MAX_SEARCH_QUERY_LENGTH = 200;
export const MAX_PAGE_SIZE = 1000;
export const MAX_COMPLETED_PAGE_SIZE = 200;

const entityId = z.string().min(1).max(100);

export const importTasksSchema = z.array(importTaskSchema).max(MAX_IMPORT_TASKS);

export const taskIdsSchema = z.array(entityId).max(MAX_BULK_TASKS);

export const bulkTaskUpdateSchema = z.object({
  listId: z.string().uuid().nullish(),
  dueDate: dateString,
  dueDateEnd: dateString,
  recurrence: z.string().max(500).nullish(),
  deviceContext: deviceContextEnum,
});

export const reorderTasksSchema = z
  .array(z.object({ id: entityId, sortOrder: z.number().int() }))
  .max(MAX_REORDER_TASKS);

export const searchTasksSchema = z.object({
  query: z.string().max(MAX_SEARCH_QUERY_LENGTH),
  tagIds: z.array(entityId).max(100).nullish(),
});

/** Page size within 1…max; a missing or non-positive value falls back to the default. */
export function clampLimit(limit: number | null | undefined, fallback: number, max: number) {
  if (limit == null || limit < 1) return Math.min(fallback, max);
  return Math.min(limit, max);
}

export function clampOffset(offset: number | null | undefined): number {
  return offset == null || offset < 0 ? 0 : offset;
}

export const createListSchema = z.object({
  id: z.string().uuid().nullish(),
  name: z.string().min(1).max(200),
  icon: z.string().max(50).nullish(),
  themeColor: z.string().max(50).nullish(),
  groupId: z.string().uuid().nullish(),
});

export const updateListSchema = z.object({
  name: z.string().min(1).max(200).nullish(),
  icon: z.string().max(50).nullish(),
  themeColor: z.string().max(50).nullish(),
  groupId: z.string().uuid().nullish(),
  locationId: z.string().uuid().nullish(),
  locationRadius: z.number().min(0.1).max(100).nullish(),
  deviceContext: deviceContextEnum,
});

export const createStepSchema = z.object({
  id: z.string().uuid().nullish(),
  taskId: z.string().uuid(),
  title: z.string().min(1).max(500),
});

export const registerInputSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email(),
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});

export const createTagSchema = z.object({
  id: z.string().uuid().nullish(),
  name: z.string().min(1).max(100),
  color: z.string().max(50).nullish(),
  deviceContext: deviceContextEnum,
  locationId: z.string().uuid().nullish(),
  locationRadius: z.number().min(0.1).max(100).nullish(),
});

export const updateTagSchema = z.object({
  name: z.string().min(1).max(100).nullish(),
  color: z.string().max(50).nullish(),
  deviceContext: deviceContextEnum,
  locationId: z.string().uuid().nullish(),
  locationRadius: z.number().min(0.1).max(100).nullish(),
});

export const createLocationSchema = z.object({
  id: z.string().uuid().nullish(),
  name: z.string().min(1).max(200),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  radius: z.number().min(0.1).max(100).nullish(),
  address: z.string().max(500).nullish(),
});

export const updateLocationSchema = z.object({
  name: z.string().min(1).max(200).nullish(),
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
  radius: z.number().min(0.1).max(100).nullish(),
  address: z.string().max(500).nullish(),
});

// Ids are opaque text (UUIDs for rows created by the app, adapter-generated for users).
const idString = z.string().min(1).max(100);

export const updateStepSchema = z.object({
  id: idString,
  title: z.string().min(1).max(500),
});

export const idListSchema = z.array(idString).max(1000);

export const reorderItemsSchema = z
  .array(z.object({ id: idString, sortOrder: z.number().int() }))
  .max(1000);

export const listGroupNameSchema = z.string().trim().min(1).max(200);

export const createConnectionInviteSchema = z.object({ taskId: idString.nullish() });

export const inviteTokenSchema = z.string().min(1).max(100);

export const shareTaskSchema = z.object({ taskId: idString, targetUserId: idString });

export const sharingIdSchema = idString;

export const sharingTargetListSchema = z.object({
  connectionId: idString,
  listId: idString.nullish(),
});

export const completeOnboardingSchema = z.object({
  lists: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        icon: z.string().max(50).nullish(),
        deviceContext: deviceContextEnum,
        location: z
          .object({
            name: z.string().min(1).max(200),
            latitude: z.number().min(-90).max(90),
            longitude: z.number().min(-180).max(180),
            address: z.string().max(500).nullish(),
          })
          .nullish(),
      }),
    )
    .max(50),
});
