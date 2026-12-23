/**
 * Date arithmetic for calendar sync (Google Calendar, CalDAV, ICS feed).
 *
 * Task dates are naive local strings in the user's time zone: "YYYY-MM-DD" or
 * "YYYY-MM-DDTHH:mm". Everything here works on those strings, so nothing depends on the
 * time zone of the server.
 */

import { toLocalDateTime } from "./task-notifications";

const MINUTE = 60_000;
export const DEFAULT_EVENT_MINUTES = 60;

/** Ends with "Z" or a UTC offset — e.g. times stored from Google before normalization. */
const UTC_OFFSET_RE = /(Z|[+-]\d{2}:?\d{2})$/i;

function parseNaive(value: string): number {
  return Date.parse(value.includes("T") ? `${value.slice(0, 16)}:00Z` : `${value}T00:00:00Z`);
}

/** Shifts a naive date or date-time by whole minutes; a date stays a date. */
export function shiftNaive(value: string, minutes: number): string {
  const shifted = new Date(parseNaive(value) + minutes * MINUTE).toISOString();
  return value.includes("T") ? shifted.slice(0, 16) : shifted.slice(0, 10);
}

export function addDaysNaive(value: string, days: number): string {
  return shiftNaive(value, days * 24 * 60);
}

/** Minutes from one naive value to another; a date counts as its midnight. */
export function minutesBetweenNaive(from: string, to: string): number {
  return (parseNaive(to) - parseNaive(from)) / MINUTE;
}

/** A task time as a naive local "YYYY-MM-DDTHH:mm" in the user's zone. */
export function toNaiveLocal(value: string, timeZone: string): string {
  if (UTC_OFFSET_RE.test(value)) return toLocalDateTime(new Date(value), timeZone).dateTime;
  return value.slice(0, 16);
}

/** The instant at which the wall clock in `timeZone` shows the naive date-time. */
export function zonedToUtc(naiveDateTime: string, timeZone: string): Date {
  const wall = parseNaive(naiveDateTime);
  const offsetAt = (instant: number) =>
    parseNaive(toLocalDateTime(new Date(instant), timeZone).dateTime) - instant;
  let instant = wall - offsetAt(wall);
  // Around a DST change the offset at the first guess can differ from the one that applies
  const offset = offsetAt(instant);
  if (wall - offset !== instant) instant = wall - offset;
  return new Date(instant);
}

/**
 * What a task occupies in a calendar. An all-day range ends on its last day (inclusive);
 * a timed one without an end takes the default length, and a date-only end of a timed
 * task means the end of that day.
 */
export type CalendarRange =
  | { allDay: true; start: string; end: string }
  | { allDay: false; start: string; end: string };

export function taskCalendarRange(
  dueDate: string,
  dueDateEnd: string | null,
  timeZone: string,
): CalendarRange {
  if (!dueDate.includes("T")) {
    const start = dueDate.slice(0, 10);
    const end = dueDateEnd ? dueDateEnd.slice(0, 10) : start;
    return { allDay: true, start, end: end > start ? end : start };
  }

  const start = toNaiveLocal(dueDate, timeZone);
  const fallback = shiftNaive(start, DEFAULT_EVENT_MINUTES);
  if (!dueDateEnd) return { allDay: false, start, end: fallback };
  const end = dueDateEnd.includes("T")
    ? toNaiveLocal(dueDateEnd, timeZone)
    : `${dueDateEnd.slice(0, 10)}T23:59`;
  return { allDay: false, start, end: end >= start ? end : fallback };
}

/**
 * The `dueDateEnd` to store for a range that came from a calendar (`end` of the same kind
 * as `start`, inclusive for dates, null when the calendar gave none).
 *
 * A calendar can't tell "no end" from the default length, nor a date-only end of a timed
 * task from 23:59 — so while the range is the one the task already has, the task keeps its
 * own notation instead of getting it back rewritten.
 */
export function dueDateEndFromCalendar(
  range: { start: string; end: string | null },
  current: { dueDate: string | null; dueDateEnd: string | null } | null,
  timeZone: string,
): string | null {
  const timed = range.start.includes("T");
  const defaultEnd = timed ? shiftNaive(range.start, DEFAULT_EVENT_MINUTES) : range.start;
  const end = range.end ?? defaultEnd;

  if (current?.dueDate) {
    const now = taskCalendarRange(current.dueDate, current.dueDateEnd, timeZone);
    if (now.start === range.start && now.end === end) return current.dueDateEnd ?? null;
  }
  return end > range.start && end !== defaultEnd ? end : null;
}
