import { createHash, createHmac } from "crypto";
import type { Task } from "../entities/task";
import type { CalendarSync } from "../entities/calendar-sync";
import type { IUserRepository } from "../repositories/user.repository";
import type { ICalendarSyncRepository } from "../repositories/calendar-sync.repository";
import type { ITaskRepository } from "../repositories/task.repository";
import type { IListRepository } from "../repositories/list.repository";
import type {
  IGoogleCalendarClient,
  GoogleCalendarEventData,
} from "../ports/google-calendar-client";
import { computeDefaultReminder } from "./task-visibility";
import { resolveTimeZone, toLocalDateTime } from "./task-notifications";
import { addDaysNaive, dueDateEndFromCalendar, taskCalendarRange } from "./calendar-time";
import { taskMatchesCalendarScope } from "./calendar.service";
import {
  COMPLETED_PREFIX,
  COMPLETED_PROPERTY,
  TASK_ID_PROPERTY,
  isImportableEvent,
  mapEvent,
  recurrenceToRrule,
  rruleToRecurrence,
  type MappedEvent,
} from "./google-event-mapping";

/** Tasks pushed by one run of the safety-net cron, per user. */
const UNSYNCED_BATCH_SIZE = 200;
const PUSH_RETRY_BASE_MS = 5 * 60_000;
const PUSH_RETRY_MAX_MS = 24 * 60 * 60_000;
/** Pulls that may fail on the same events before the sync token moves past them. */
const MAX_FAILED_PULLS = 3;

/**
 * The id SweptMind gives the event of a task. It's derived from the task, so two pushes of
 * the same new task can't create two events — the second insert is refused by Google.
 * Google allows only base32hex characters (a–v, 0–9).
 */
export function googleEventIdForTask(taskId: string): string {
  const compact = taskId.toLowerCase().replace(/-/g, "");
  if (/^[0-9a-v]{8,200}$/.test(compact)) return `sm${compact}`;
  return `sm${createHash("sha256").update(taskId).digest("hex")}`;
}

/** Pull update for an existing task: only what actually changed in Google. */
function changesFromEvent(
  task: Task,
  { fields, eventEnd }: MappedEvent,
  keepRecurrence: boolean,
  timeZone: string,
): Partial<Task> | null {
  const changes: Partial<Task> = {};
  if (task.title !== fields.title) changes.title = fields.title;
  if ((task.notes ?? null) !== fields.notes) changes.notes = fields.notes;
  if (task.dueDate !== fields.dueDate) {
    changes.dueDate = fields.dueDate;
    // Move only the automatic reminder; a reminder set by the user stays
    if (!task.reminderAt || task.reminderAt === computeDefaultReminder(task.dueDate)) {
      changes.reminderAt = computeDefaultReminder(fields.dueDate);
    }
  }
  // An end the task already has in its own notation (date-only, or explicit default length)
  // isn't rewritten by its round trip through Google
  const dueDateEnd = dueDateEndFromCalendar(
    { start: fields.dueDate, end: eventEnd },
    task,
    timeZone,
  );
  if ((task.dueDateEnd ?? null) !== dueDateEnd) changes.dueDateEnd = dueDateEnd;
  const recurrence = fields.recurrence ?? (keepRecurrence ? (task.recurrence ?? null) : null);
  if ((task.recurrence ?? null) !== recurrence) changes.recurrence = recurrence;
  return Object.keys(changes).length > 0 ? changes : null;
}

/**
 * Compute an HMAC-SHA256 token for a Google Calendar webhook channel.
 * Used both when registering a watch (to send the token to Google) and
 * when receiving webhook notifications (to verify the echoed token).
 */
export function computeChannelToken(channelId: string): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error("AUTH_SECRET is not set — cannot compute channel token");
  }
  return createHmac("sha256", secret).update(channelId).digest("hex");
}

/** What one pull from Google Calendar did; `skipped` = events that changed nothing. */
export interface GoogleCalendarPullStats {
  events: number;
  created: number;
  updated: number;
  deleted: number;
  skipped: number;
  /** Events that threw; the sync token stays put so the next pull retries them. */
  failed: number;
  fullSync: boolean;
}

/** One-line summary of a pull for the server log. */
export function describePullStats(stats: GoogleCalendarPullStats | null): string {
  if (!stats) return "pull disabled";
  return (
    `${stats.events} events${stats.fullSync ? " (full sync)" : ""}: ` +
    `${stats.created} created, ${stats.updated} updated, ${stats.deleted} deleted, ` +
    `${stats.skipped} unchanged` +
    (stats.failed > 0 ? `, ${stats.failed} failed` : "")
  );
}

export class GoogleCalendarService {
  /** One pull per user at a time — a webhook and the cron would otherwise import an event twice. */
  private readonly pullQueue = new Map<string, Promise<unknown>>();
  /** Consecutive pulls per user in which some event failed. */
  private readonly failedPulls = new Map<string, number>();
  /** Tasks whose push keeps failing: when the safety-net cron may try them again. */
  private readonly pushBackoff = new Map<string, { failures: number; retryAt: number }>();

  constructor(
    private readonly userRepo: IUserRepository,
    private readonly syncRepo: ICalendarSyncRepository,
    private readonly gcalClient: IGoogleCalendarClient,
    private readonly taskRepo?: ITaskRepository,
    private readonly listRepo?: IListRepository,
  ) {}

  /**
   * Push a task to Google Calendar: creates its event, updates it, or removes it when the
   * task no longer belongs in the calendar.
   */
  async pushTask(userId: string, task: Task): Promise<void> {
    const settings = await this.userRepo.getGoogleCalendarSettings(userId);
    if (!settings.enabled || settings.direction === "pull") return;

    const entry = await this.syncRepo.findGoogleEntryByTaskId(task.id);
    const fromGoogle = entry ? isFromGoogle(entry) : false;

    // An event that came from Google stays linked whatever the scope setting says —
    // otherwise editing an imported all-day event would remove it from the user's calendar
    const inScope =
      !!task.dueDate &&
      (fromGoogle || taskMatchesCalendarScope(task, settings.syncAll, settings.syncDateRange));

    if (!inScope) {
      // The task left the scope (e.g. lost its time) → its event must not stay behind
      if (entry && !fromGoogle) await this.removeEvent(userId, settings.calendarId, entry);
      return;
    }

    const event = this.taskToEvent(task, resolveTimeZone(settings.timeZone));

    if (entry?.googleCalendarEventId) {
      const eventId = entry.googleCalendarEventId;
      const { recurrence: _taskRule, ...fields } = event;
      const patched = await this.gcalClient.patchEvent(userId, settings.calendarId, eventId, {
        ...fields,
        ...(await this.recurrencePatch(userId, settings.calendarId, eventId, task, fromGoogle)),
      });
      if (patched) return;

      // The event is gone from Google. One that lived there is not recreated — the pull
      // handles its deletion; SweptMind's own gets a new event below
      await this.unlink(entry);
      if (fromGoogle) return;
    }

    // A finished task doesn't get a new event
    if (task.isCompleted) return;

    await this.createEvent(userId, settings.calendarId, task, event);
  }

  /** Which of the tasks have an event in Google Calendar that SweptMind may delete. */
  async findTasksInCalendar(userId: string, taskIds: string[]): Promise<string[]> {
    if (taskIds.length === 0) return [];
    const settings = await this.userRepo.getGoogleCalendarSettings(userId);
    if (!settings.enabled || settings.direction === "pull") return [];

    const entries = await this.syncRepo.findByTaskIds(taskIds);
    return taskIds.filter((id) => {
      const entry = entries.get(id);
      return entry?.userId === userId && !!entry.googleCalendarEventId;
    });
  }

  /**
   * Delete the Google Calendar event associated with a task.
   */
  async deleteTaskEvent(userId: string, taskId: string): Promise<void> {
    const settings = await this.userRepo.getGoogleCalendarSettings(userId);
    if (!settings.enabled || settings.direction === "pull") return;

    const entry = await this.syncRepo.findGoogleEntryByTaskId(taskId);
    if (!entry?.googleCalendarEventId) return;

    await this.removeEvent(userId, settings.calendarId, entry);
  }

  /**
   * Pull changes from Google Calendar and create/update tasks. Returns what changed
   * (null when pulling is off) so the caller can log it.
   */
  async pullChanges(userId: string): Promise<GoogleCalendarPullStats | null> {
    const previous = this.pullQueue.get(userId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.pullChangesNow(userId));
    this.pullQueue.set(userId, run);
    try {
      return await run;
    } finally {
      if (this.pullQueue.get(userId) === run) this.pullQueue.delete(userId);
    }
  }

  private async pullChangesNow(userId: string): Promise<GoogleCalendarPullStats | null> {
    const settings = await this.userRepo.getGoogleCalendarSettings(userId);
    if (!settings.enabled || settings.direction === "push") return null;
    if (!this.taskRepo || !this.listRepo) return null;

    const result = await this.gcalClient.listEvents(
      userId,
      settings.calendarId,
      settings.syncToken ?? undefined,
    );

    const stats: GoogleCalendarPullStats = {
      events: result.items.length,
      created: 0,
      updated: 0,
      deleted: 0,
      skipped: 0,
      failed: 0,
      fullSync: !settings.syncToken,
    };

    const targetListId = settings.targetListId;
    if (targetListId) {
      const context = {
        userId,
        targetListId,
        timeZone: resolveTimeZone(settings.timeZone),
        today: toLocalDateTime(new Date(), resolveTimeZone(settings.timeZone)).date,
      };
      for (const event of result.items) {
        // One event that can't be processed must not block the ones after it
        try {
          stats[await this.applyEvent(event, context)]++;
        } catch (error) {
          stats.failed++;
          console.error(`[gcal] event ${event.id} of user ${userId} failed:`, error);
        }
      }
    } else {
      stats.skipped = stats.events;
    }

    // The token moves only past events that were processed. Failed ones are retried by the
    // next pull (processing is idempotent) — a few times, then they are given up so that a
    // single broken event can't hold the sync on one spot forever.
    const failedPulls = stats.failed > 0 ? (this.failedPulls.get(userId) ?? 0) + 1 : 0;
    const giveUp = failedPulls >= MAX_FAILED_PULLS;
    if (stats.failed === 0 || giveUp) {
      this.failedPulls.delete(userId);
      if (giveUp) {
        console.error(`[gcal] user ${userId}: skipping ${stats.failed} events that keep failing`);
      }
      if (result.nextSyncToken) {
        await this.userRepo.updateGoogleCalendarSyncToken(userId, result.nextSyncToken);
      }
    } else {
      this.failedPulls.set(userId, failedPulls);
    }

    return stats;
  }

  private async applyEvent(
    event: GoogleCalendarEventData,
    context: { userId: string; targetListId: string; timeZone: string; today: string },
  ): Promise<"created" | "updated" | "deleted" | "skipped"> {
    const { userId, targetListId, timeZone, today } = context;
    const taskRepo = this.taskRepo!;
    if (!event.id) return "skipped";

    const syncEntry = await this.syncRepo.findByGoogleEventId(userId, event.id);
    const fromGoogle = syncEntry ? isFromGoogle(syncEntry) : false;

    if (event.status === "cancelled") {
      // Event deleted in Google Calendar → delete the task, unless it's already done:
      // finished work is never deleted from the other side
      if (!syncEntry) return "skipped";
      const task = await taskRepo.findById(syncEntry.taskId, userId);
      if (!task || task.isCompleted) {
        await this.unlink(syncEntry);
        return "skipped";
      }
      await taskRepo.delete(syncEntry.taskId, userId);
      await this.syncRepo.deleteByTaskId(syncEntry.taskId);
      return "deleted";
    }

    if (!isImportableEvent(event)) {
      // Birthday, holiday, … imported before this filter existed → remove it
      if (!syncEntry || !fromGoogle) return "skipped";
      await taskRepo.delete(syncEntry.taskId, userId);
      await this.syncRepo.deleteByTaskId(syncEntry.taskId);
      return "deleted";
    }

    if (syncEntry) {
      const task = await taskRepo.findById(syncEntry.taskId, userId);
      if (!task) return "skipped";
      // A series stays on the task's current occurrence instead of jumping to today
      const floor = task.dueDate?.slice(0, 10) ?? today;
      const mapped = mapEvent(event, timeZone, floor);
      // Recurrence of tasks created in SweptMind wasn't sent to Google before — keep it
      const changes = changesFromEvent(task, mapped, !fromGoogle, timeZone);
      if (!changes) return "skipped";
      await taskRepo.update(syncEntry.taskId, userId, changes);
      await this.syncRepo.updateEtag(syncEntry.id, `"${Date.now()}"`);
      return "updated";
    }

    // An event SweptMind itself pushed, seen before its sync row was written (or after the
    // row was lost) — it must never come back as a second task
    const ownTaskId = event.extendedProperties?.private?.[TASK_ID_PROPERTY];
    if (ownTaskId) {
      const task = await taskRepo.findById(ownTaskId, userId);
      const linked = task ? await this.syncRepo.findGoogleEntryByTaskId(task.id) : undefined;
      if (task && !linked) {
        if (task.dueDate) await this.link(userId, task, event.id);
        return "skipped";
      }
      if (event.id === googleEventIdForTask(ownTaskId)) return "skipped";
      // Otherwise it's a copy the user made in Google Calendar → a new task like any other
    }

    const { fields } = mapEvent(event, timeZone, today);
    const minSort = await taskRepo.findMinSortOrder(targetListId);
    const task = await taskRepo.create({
      userId,
      listId: targetListId,
      ...fields,
      reminderAt: computeDefaultReminder(fields.dueDate),
      sortOrder: (minSort ?? 1) - 1,
    });
    const entry = await this.syncRepo.upsert({
      userId,
      taskId: task.id,
      icalUid: `gcal-${event.id}`,
      etag: `"${task.updatedAt.getTime()}"`,
    });
    await this.syncRepo.updateGoogleEventId(entry.id, event.id);
    return "created";
  }

  /**
   * Register a webhook watch channel for push notifications. The new channel is registered
   * first and only then replaces the stored one — a failure leaves the old one in place and
   * the renewal cron picks the user up again.
   */
  async registerWatch(userId: string, webhookUrl: string): Promise<void> {
    const settings = await this.userRepo.getGoogleCalendarSettings(userId);
    if (!settings.enabled) return;

    const channelId = crypto.randomUUID();
    const token = computeChannelToken(channelId);
    const { expiration, resourceId } = await this.gcalClient.watchEvents(
      userId,
      settings.calendarId,
      channelId,
      webhookUrl,
      token,
    );

    await this.userRepo.updateGoogleCalendarChannel(
      userId,
      channelId,
      new Date(Number(expiration)),
    );

    // The resource id names the watched calendar, so the one just returned also stops the
    // channel being replaced (its own was never stored)
    if (settings.channelId && resourceId) {
      await this.stopChannelQuietly(userId, settings.channelId, resourceId);
    }
  }

  /**
   * Disconnect Google Calendar: stop the watch channel, turn the sync off and forget the
   * Google tokens. Tasks and events stay as they are.
   */
  async disconnect(userId: string, webhookUrl: string): Promise<void> {
    const settings = await this.userRepo.getGoogleCalendarSettings(userId);

    if (settings.channelId) {
      // Stopping a channel needs the calendar's resource id, which only a watch call
      // returns — a throwaway channel gives it and is stopped right away
      try {
        const probeId = crypto.randomUUID();
        const { resourceId } = await this.gcalClient.watchEvents(
          userId,
          settings.calendarId,
          probeId,
          webhookUrl,
          computeChannelToken(probeId),
        );
        if (resourceId) {
          await this.stopChannelQuietly(userId, probeId, resourceId);
          await this.stopChannelQuietly(userId, settings.channelId, resourceId);
        }
      } catch (error) {
        // Without it the channel expires on its own within a week
        console.warn(`[gcal] could not stop the watch channel of user ${userId}:`, error);
      }
    }

    await this.userRepo.updateGoogleCalendarChannel(userId, null, null);
    await this.userRepo.updateGoogleCalendarEnabled(userId, false);
    await this.userRepo.updateGoogleCalendarSyncToken(userId, null);
    await this.gcalClient.clearTokens(userId);
    this.failedPulls.delete(userId);
  }

  /**
   * Safety net for pushes that failed when the task changed: pushes unfinished tasks in
   * the sync scope that have no event yet. A task that keeps failing is retried with a
   * growing delay (5 min doubling up to a day) instead of on every run.
   */
  async pushUnsyncedTasks(userId: string): Promise<number> {
    const settings = await this.userRepo.getGoogleCalendarSettings(userId);
    if (!settings.enabled || settings.direction === "pull") return 0;

    const tasks = await this.syncRepo.findTasksWithoutGoogleEvent(
      userId,
      { syncAll: settings.syncAll, syncDateRange: settings.syncDateRange },
      UNSYNCED_BATCH_SIZE,
    );

    let pushed = 0;
    for (const task of tasks) {
      const backoff = this.pushBackoff.get(task.id);
      if (backoff && backoff.retryAt > Date.now()) continue;
      try {
        await this.pushTask(userId, task);
        this.pushBackoff.delete(task.id);
        pushed++;
      } catch (error) {
        const failures = (backoff?.failures ?? 0) + 1;
        const delay = Math.min(PUSH_RETRY_BASE_MS * 2 ** (failures - 1), PUSH_RETRY_MAX_MS);
        this.pushBackoff.set(task.id, { failures, retryAt: Date.now() + delay });
        console.error(`Failed to push task ${task.id} (attempt ${failures}):`, error);
      }
    }
    return pushed;
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private async createEvent(
    userId: string,
    calendarId: string,
    task: Task,
    event: GoogleCalendarEventData,
  ): Promise<void> {
    const eventId = googleEventIdForTask(task.id);
    let created = await this.gcalClient.insertEvent(userId, calendarId, { ...event, id: eventId });
    if (!created) {
      // The id is taken: a concurrent push created the event, or it existed before and was
      // deleted (Google keeps deleted events) → update it and bring it back
      created = await this.gcalClient.patchEvent(userId, calendarId, eventId, {
        ...event,
        recurrence: event.recurrence ?? [],
        status: "confirmed",
      });
    }
    // Last resort: an event under an id Google picks
    created ??= await this.gcalClient.insertEvent(userId, calendarId, event);
    if (!created) throw new Error(`Could not create a calendar event for task ${task.id}`);

    await this.link(userId, task, created.id ?? eventId);
  }

  /** Records which event belongs to the task — on the task's existing row when it has one. */
  private async link(userId: string, task: Task, eventId: string): Promise<void> {
    const existing = await this.syncRepo.findByTaskId(task.id);
    const entry =
      existing?.userId === userId
        ? existing
        : await this.syncRepo.upsert({
            userId,
            taskId: task.id,
            icalUid: `sweptmind-${task.id}`,
            etag: `"${task.updatedAt.getTime()}"`,
          });
    await this.syncRepo.updateGoogleEventId(entry.id, eventId);
  }

  /**
   * Drops the link to the Google event. A row made for Google goes away; a row a CalDAV
   * client knows the task by stays and only loses the event id.
   */
  private async unlink(entry: CalendarSync): Promise<void> {
    if (entry.icalUid.startsWith("sweptmind-") || entry.icalUid.startsWith("gcal-")) {
      await this.syncRepo.deleteByIcalUid(entry.userId, entry.icalUid);
    } else {
      await this.syncRepo.updateGoogleEventId(entry.id, null);
    }
  }

  /**
   * Deletes the event. The link goes first: the deletion comes back through the webhook as
   * a cancelled event, and with the link still there the pull would delete the task.
   */
  private async removeEvent(userId: string, calendarId: string, entry: CalendarSync) {
    await this.unlink(entry);
    if (entry.googleCalendarEventId) {
      await this.gcalClient.deleteEvent(userId, calendarId, entry.googleCalendarEventId);
    }
  }

  private async stopChannelQuietly(userId: string, channelId: string, resourceId: string) {
    try {
      await this.gcalClient.stopChannel(userId, channelId, resourceId);
    } catch (error) {
      console.warn(`[gcal] could not stop channel ${channelId}:`, error);
    }
  }

  /**
   * The `recurrence` to send when updating an event. SweptMind's own events simply follow
   * the task (an empty list removes a recurrence dropped in SweptMind). An event that came
   * from Google can carry what a task can't hold — an end (UNTIL, COUNT), skipped dates, a
   * rule like "second Tuesday" — so its rule is replaced only when the task's recurrence
   * really differs from it.
   */
  private async recurrencePatch(
    userId: string,
    calendarId: string,
    eventId: string,
    task: Task,
    fromGoogle: boolean,
  ): Promise<{ recurrence?: string[] }> {
    const rrule = task.recurrence ? recurrenceToRrule(task.recurrence) : null;
    if (!fromGoogle) return { recurrence: rrule ?? [] };
    // No recurrence on the task can also mean "a rule SweptMind doesn't understand"
    if (!rrule || !task.dueDate) return {};

    const current = await this.gcalClient.getEvent(userId, calendarId, eventId);
    const currentRecurrence = rruleToRecurrence(current?.recurrence, task.dueDate);
    return currentRecurrence === task.recurrence ? {} : { recurrence: rrule };
  }

  private taskToEvent(task: Task, timeZone: string): GoogleCalendarEventData {
    const range = taskCalendarRange(task.dueDate ?? "", task.dueDateEnd, timeZone);

    // Google requires RFC3339 (with seconds) plus an offset or an explicit time zone — and
    // the time zone is mandatory for recurring events, so it's always sent. An all-day
    // event ends on the day after its last one (exclusive end).
    const start = range.allDay
      ? { date: range.start }
      : { dateTime: `${range.start}:00`, timeZone };
    const end = range.allDay
      ? { date: addDaysNaive(range.end, 1) }
      : { dateTime: `${range.end}:00`, timeZone };

    const recurrence = task.recurrence ? recurrenceToRrule(task.recurrence) : null;

    // A finished task keeps its event, marked as done. It is never sent as "cancelled":
    // for Google that is a deleted event, and the deletion would come back with the next
    // pull and delete the task.
    return {
      summary: task.isCompleted ? `${COMPLETED_PREFIX}${task.title}` : task.title,
      // An empty string clears notes removed in SweptMind (a missing field would keep them)
      description: task.notes ?? "",
      start,
      end,
      extendedProperties: {
        private: {
          [TASK_ID_PROPERTY]: task.id,
          [COMPLETED_PROPERTY]: task.isCompleted ? "1" : "0",
        },
      },
      ...(recurrence ? { recurrence } : {}),
    };
  }
}

/** The event existed in Google first (imported), as opposed to one SweptMind created. */
function isFromGoogle(entry: CalendarSync): boolean {
  return entry.icalUid.startsWith("gcal-");
}
