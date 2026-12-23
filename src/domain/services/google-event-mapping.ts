/**
 * Mapping between Google Calendar events and SweptMind tasks.
 *
 * Task dates are naive local strings in the user's time zone ("YYYY-MM-DD" or
 * "YYYY-MM-DDTHH:mm"); Google times are RFC3339 with an offset.
 */

import type { GoogleCalendarEventData } from "../ports/google-calendar-client";
import { parseRecurrence } from "./recurrence";
import { toLocalDateTime } from "./task-notifications";
import {
  DEFAULT_EVENT_MINUTES,
  addDaysNaive,
  dueDateEndFromCalendar,
  minutesBetweenNaive,
  shiftNaive,
} from "./calendar-time";
import { resolveSeries } from "./rrule-occurrences";

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** Marks a finished task in the calendar; the event itself stays (see `taskToEvent`). */
export const COMPLETED_PREFIX = "✓ ";

/** Private extended properties SweptMind writes on the events it pushes. */
export const TASK_ID_PROPERTY = "sweptmindTaskId";
export const COMPLETED_PROPERTY = "sweptmindCompleted";

export function stripCompletedPrefix(title: string): string {
  return title.startsWith(COMPLETED_PREFIX) ? title.slice(COMPLETED_PREFIX.length) : title;
}

function parseRrule(rrule: string): Map<string, string> {
  return new Map(
    rrule
      .replace(/^RRULE:/i, "")
      .split(";")
      .map((part) => part.toUpperCase().split("=") as [string, string]),
  );
}

/**
 * RRULE → SweptMind recurrence. Patterns SweptMind can't express (e.g. "second Tuesday of
 * the month") return null rather than a recurrence on the wrong days. UNTIL, COUNT and
 * EXDATE have no counterpart in a SweptMind recurrence — `eventToTaskFields` applies them
 * when it places the task.
 */
export function rruleToRecurrence(
  recurrence: string[] | undefined,
  startDate: string,
): string | null {
  const rrule = recurrence?.find((r) => /^RRULE:/i.test(r));
  if (!rrule) return null;

  const rule = parseRrule(rrule);
  const interval = Number(rule.get("INTERVAL") ?? "1");
  if (!Number.isInteger(interval) || interval < 1) return null;
  const withInterval = (type: string) => (interval > 1 ? `${type}:${interval}` : type);
  const byDay = rule.get("BYDAY");
  const startDay = Number(startDate.slice(8, 10));
  const startMonth = Number(startDate.slice(5, 7));
  // Clients other than Google spell out the day the series starts on (BYMONTHDAY=15)
  const onStartDay = !rule.has("BYMONTHDAY") || Number(rule.get("BYMONTHDAY")) === startDay;

  switch (rule.get("FREQ")) {
    case "DAILY":
      if (byDay || rule.has("BYMONTHDAY") || rule.has("BYMONTH")) return null;
      return withInterval("DAILY");
    case "WEEKLY": {
      const days = byDay
        ? byDay.split(",").map((code) => DAY_CODES.indexOf(code.replace(/^[+-]?\d+/, "")))
        : [new Date(`${startDate.slice(0, 10)}T00:00:00Z`).getUTCDay()];
      if (days.some((d) => d < 0 || Number.isNaN(d))) return null;
      const daysStr = [...new Set(days)].sort((a, b) => a - b).join(",");
      return interval > 1 ? `WEEKLY:${interval}:${daysStr}` : `WEEKLY:${daysStr}`;
    }
    case "MONTHLY":
      if (byDay || rule.has("BYSETPOS") || rule.has("BYMONTH")) return null;
      if (rule.get("BYMONTHDAY") === "-1") return withInterval("MONTHLY_LAST");
      return onStartDay ? withInterval("MONTHLY") : null;
    case "YEARLY":
      if (byDay || rule.has("BYSETPOS") || !onStartDay) return null;
      if (rule.has("BYMONTH") && Number(rule.get("BYMONTH")) !== startMonth) return null;
      return withInterval("YEARLY");
    default:
      return null;
  }
}

/** SweptMind recurrence → RRULE (the series starts on the task's due date). */
export function recurrenceToRrule(recurrence: string): string[] | null {
  const parsed = parseRecurrence(recurrence);
  if (!parsed) return null;
  const interval = parsed.interval > 1 ? `;INTERVAL=${parsed.interval}` : "";

  switch (parsed.type) {
    case "DAILY":
      return [`RRULE:FREQ=DAILY${interval}`];
    case "WEEKLY":
      return [
        `RRULE:FREQ=WEEKLY${interval};BYDAY=${parsed.days.map((d) => DAY_CODES[d]).join(",")}`,
      ];
    case "MONTHLY":
      return [`RRULE:FREQ=MONTHLY${interval}`];
    case "MONTHLY_LAST":
      return [`RRULE:FREQ=MONTHLY${interval};BYMONTHDAY=-1`];
    case "YEARLY":
      return [`RRULE:FREQ=YEARLY${interval}`];
  }
}

/**
 * Only the user's own events become tasks: no birthdays, Gmail-generated events,
 * out-of-office/focus time, public calendars (holidays) or declined invitations.
 * A modified occurrence of a recurring series is skipped — the series is one task.
 */
export function isImportableEvent(event: GoogleCalendarEventData): boolean {
  if (event.eventType && event.eventType !== "default") return false;
  if (event.recurringEventId) return false;
  if (event.organizer?.email?.endsWith("@group.v.calendar.google.com")) return false;
  if (event.attendees?.some((a) => a.self && a.responseStatus === "declined")) return false;
  return true;
}

export interface EventTaskFields {
  title: string;
  notes: string | null;
  dueDate: string;
  dueDateEnd: string | null;
  recurrence: string | null;
}

/** Task fields plus where the event really ends (inclusive day for an all-day event). */
export interface MappedEvent {
  fields: EventTaskFields;
  eventEnd: string;
}

/**
 * Maps an event to a task. A recurring series is placed on its first occurrence on or
 * after `floorDate` (today for new tasks, the task's current occurrence for updates), also
 * when SweptMind can't express its rule — then the task is a one-off on that date. A
 * series that has run out (UNTIL / COUNT) sits on its last occurrence without recurrence.
 */
export function mapEvent(
  event: GoogleCalendarEventData,
  timeZone: string,
  floorDate: string,
): MappedEvent {
  let dueDate: string;
  let eventEnd: string;

  if ("dateTime" in event.start && event.start.dateTime) {
    dueDate = toLocalDateTime(new Date(event.start.dateTime), timeZone).dateTime;
    const end =
      "dateTime" in event.end && event.end.dateTime
        ? toLocalDateTime(new Date(event.end.dateTime), timeZone).dateTime
        : null;
    eventEnd = end && end >= dueDate ? end : shiftNaive(dueDate, DEFAULT_EVENT_MINUTES);
  } else {
    dueDate = "date" in event.start ? event.start.date : "";
    // Google's all-day end is exclusive
    const end = "date" in event.end && event.end.date ? addDaysNaive(event.end.date, -1) : null;
    eventEnd = end && end > dueDate ? end : dueDate;
  }

  let recurrence: string | null = null;
  const isSeries = event.recurrence?.some((line) => /^RRULE:/i.test(line)) ?? false;
  if (isSeries && dueDate) {
    const expressible = rruleToRecurrence(event.recurrence, dueDate);
    const position = resolveSeries(event.recurrence, dueDate, timeZone, floorDate);
    // A rule that can't be followed at all: better today than its start years ago
    const date =
      position?.date ?? (dueDate.slice(0, 10) < floorDate ? floorDate : dueDate.slice(0, 10));
    recurrence = position && !position.isLast ? expressible : null;

    const moved = minutesBetweenNaive(dueDate.slice(0, 10), date);
    if (moved !== 0) {
      dueDate = shiftNaive(dueDate, moved);
      eventEnd = shiftNaive(eventEnd, moved);
    }
  }

  const completed = event.extendedProperties?.private?.[COMPLETED_PROPERTY] === "1";
  // Google lets an event have no title; a task needs one
  const summary = event.summary || "(no title)";

  return {
    fields: {
      title: completed ? stripCompletedPrefix(summary) : summary,
      notes: event.description || null,
      dueDate,
      dueDateEnd: dueDateEndFromCalendar({ start: dueDate, end: eventEnd }, null, timeZone),
      recurrence,
    },
    eventEnd,
  };
}

export function eventToTaskFields(
  event: GoogleCalendarEventData,
  timeZone: string,
  floorDate: string,
): EventTaskFields {
  return mapEvent(event, timeZone, floorDate).fields;
}
