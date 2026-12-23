import type { Task } from "../entities/task";
import type { CalendarSync } from "../entities/calendar-sync";
import type {
  CalendarTask,
  ICalendarSyncRepository,
} from "../repositories/calendar-sync.repository";
import type { ITaskRepository } from "../repositories/task.repository";
import type { VeventTaskData } from "../entities/calendar";
import { computeDefaultReminder } from "./task-visibility";
import { resolveTimeZone } from "./task-notifications";
import { dueDateEndFromCalendar } from "./calendar-time";
import { stripCompletedPrefix } from "./google-event-mapping";

/**
 * How long a completed task stays in the calendar feeds. Without a limit the feed (and
 * every poll of it) would grow for as long as the account exists.
 */
export const COMPLETED_FEED_DAYS = 90;

/** Does the task belong in the user's calendar under their sync settings? */
export function taskMatchesCalendarScope(
  task: Pick<Task, "dueDate" | "dueDateEnd" | "forceCalendarSync">,
  syncAll: boolean,
  syncDateRange: boolean,
): boolean {
  if (!task.dueDate) return false;
  if (task.forceCalendarSync || syncAll) return true;
  if (task.dueDate.includes("T")) return true;
  return syncDateRange && task.dueDateEnd != null;
}

export class CalendarService {
  constructor(
    private readonly syncRepo: ICalendarSyncRepository,
    private readonly taskRepo: ITaskRepository,
  ) {}

  /**
   * Tasks shown in the ICS feed and over CalDAV, each with the UID calendar clients know
   * it by. Completed tasks drop out after `COMPLETED_FEED_DAYS`.
   */
  async getCalendarTasks(
    userId: string,
    syncAll: boolean,
    syncDateRange: boolean = false,
    now: Date = new Date(),
  ): Promise<CalendarTask[]> {
    const completedSince = new Date(now.getTime() - COMPLETED_FEED_DAYS * 86_400_000);
    const items = await this.syncRepo.findCalendarTasks(userId, completedSince);
    return items.filter(({ task }) => taskMatchesCalendarScope(task, syncAll, syncDateRange));
  }

  /**
   * Changes whenever the set of calendar tasks or any of them changes — the CalDAV ctag
   * and the feed's ETag, so a client that polls can tell there is nothing new.
   */
  collectionVersion(items: CalendarTask[]): string {
    const newest = items.reduce((max, { task }) => Math.max(max, task.updatedAt.getTime()), 0);
    return `${newest}-${items.length}`;
  }

  /**
   * The task a calendar client means by a UID: a UID it gave the task itself, or — for a
   * task that never had one — the task's id, which is what it is served under.
   */
  async findTaskByIcalUid(
    userId: string,
    icalUid: string,
  ): Promise<{ task: Task; syncEntry: CalendarSync | undefined } | undefined> {
    const syncEntry = await this.syncRepo.findByIcalUid(userId, icalUid);
    const task = await this.taskRepo.findById(syncEntry?.taskId ?? icalUid, userId);
    return task ? { task, syncEntry } : undefined;
  }

  async upsertFromIcal(
    userId: string,
    defaultListId: string,
    data: VeventTaskData,
    timeZone?: string | null,
  ): Promise<{ task: Task; syncEntry: CalendarSync; created: boolean }> {
    const zone = resolveTimeZone(timeZone);
    const existing = await this.findTaskByIcalUid(userId, data.icalUid);
    let task: Task;

    if (existing) {
      const current = existing.task;
      const updates: Partial<Task> = {
        // A finished task is served with a tick in front of its title
        title: current.isCompleted ? stripCompletedPrefix(data.title) : data.title,
        notes: data.notes,
        dueDate: data.dueDate,
        dueDateEnd: data.dueDate
          ? dueDateEndFromCalendar({ start: data.dueDate, end: data.rangeEnd }, current, zone)
          : null,
      };
      // Move only the automatic reminder; a reminder set by the user stays
      if (
        data.dueDate !== current.dueDate &&
        (!current.reminderAt || current.reminderAt === computeDefaultReminder(current.dueDate))
      ) {
        updates.reminderAt = computeDefaultReminder(data.dueDate);
      }
      // `undefined` = a rule SweptMind can't express → the task keeps what it has
      if (data.recurrence !== undefined) updates.recurrence = data.recurrence;
      // An event has no "done" state, so a client can't un-complete a task by leaving it out
      if (data.isCompleted && !current.isCompleted) {
        updates.isCompleted = true;
        updates.completedAt = new Date();
      }
      task = await this.taskRepo.update(current.id, userId, updates);
    } else {
      const minSort = await this.taskRepo.findMinSortOrder(defaultListId);
      task = await this.taskRepo.create({
        userId,
        listId: defaultListId,
        title: data.title,
        notes: data.notes,
        dueDate: data.dueDate,
        dueDateEnd: data.dueDate
          ? dueDateEndFromCalendar({ start: data.dueDate, end: data.rangeEnd }, null, zone)
          : null,
        reminderAt: computeDefaultReminder(data.dueDate),
        recurrence: data.recurrence ?? null,
        sortOrder: (minSort ?? 1) - 1,
      });
      if (data.isCompleted) {
        task = await this.taskRepo.update(task.id, userId, {
          isCompleted: true,
          completedAt: new Date(),
        });
      }
    }

    const syncEntry = await this.syncRepo.upsert({
      userId,
      taskId: task.id,
      icalUid: existing?.syncEntry?.icalUid ?? data.icalUid,
      etag: this.generateEtag(task),
    });

    return { task, syncEntry, created: !existing };
  }

  async deleteFromIcal(userId: string, icalUid: string): Promise<void> {
    const existing = await this.findTaskByIcalUid(userId, icalUid);
    if (!existing) return;
    await this.taskRepo.delete(existing.task.id, userId);
    await this.syncRepo.deleteByTaskId(existing.task.id);
  }

  generateEtag(task: Task): string {
    return `"${task.updatedAt.getTime()}"`;
  }
}
