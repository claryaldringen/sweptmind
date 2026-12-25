import type { CalendarSync } from "../entities/calendar-sync";
import type { Task } from "../entities/task";

/** A task with the UID a calendar client knows it by (null = none yet, the task id serves). */
export interface CalendarTask {
  task: Task;
  icalUid: string | null;
}

export interface CalendarSyncScope {
  syncAll: boolean;
  syncDateRange: boolean;
}

export interface ICalendarSyncRepository {
  findByUserId(userId: string): Promise<CalendarSync[]>;
  /**
   * The row that gives the task its UID for CalDAV / ICS. A task normally has one row; with
   * more (older data) the one a calendar client created wins, always the same one.
   */
  findByTaskId(taskId: string): Promise<CalendarSync | undefined>;
  /** The task's row that points to its Google Calendar event. */
  findGoogleEntryByTaskId(taskId: string): Promise<CalendarSync | undefined>;
  findByIcalUid(userId: string, icalUid: string): Promise<CalendarSync | undefined>;
  /** Atomic on (userId, icalUid) — concurrent calls end up with one row. */
  upsert(data: {
    userId: string;
    taskId: string;
    icalUid: string;
    etag: string;
  }): Promise<CalendarSync>;
  updateEtag(id: string, etag: string): Promise<void>;
  deleteByTaskId(taskId: string): Promise<void>;
  deleteByIcalUid(userId: string, icalUid: string): Promise<void>;
  findByGoogleEventId(userId: string, eventId: string): Promise<CalendarSync | undefined>;
  updateGoogleEventId(id: string, googleEventId: string | null): Promise<void>;
  /** Per task the row with a Google event when there is one. */
  findByTaskIds(taskIds: string[]): Promise<Map<string, CalendarSync>>;
  /**
   * Dated tasks for the calendar feeds with their UIDs in one query: everything unfinished
   * and what was completed since `completedSince`.
   */
  findCalendarTasks(userId: string, completedSince: Date): Promise<CalendarTask[]>;
  /** Unfinished dated tasks in the sync scope that have no Google Calendar event yet. */
  findTasksWithoutGoogleEvent(
    userId: string,
    scope: CalendarSyncScope,
    limit: number,
  ): Promise<Task[]>;
}
