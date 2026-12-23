/**
 * Arithmetic on a task's naive local dates (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`).
 *
 * Everything is computed from the date parts on a UTC calendar, so the result never
 * depends on the server's time zone or on daylight saving changes.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTES_PER_DAY = 24 * 60;

function dayNumber(value: string): number {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(year, month - 1, day) / DAY_MS);
}

function formatDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Minutes of the time part, or null for a date-only value. */
function minutesOfDay(value: string): number | null {
  const time = value.split("T")[1];
  if (!time) return null;
  const [hours, minutes] = time.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return hours * 60 + minutes;
}

function formatMinutes(totalMinutes: number): string {
  const day = Math.floor(totalMinutes / MINUTES_PER_DAY);
  const rest = totalMinutes - day * MINUTES_PER_DAY;
  const hh = String(Math.floor(rest / 60)).padStart(2, "0");
  const mm = String(rest % 60).padStart(2, "0");
  return `${formatDay(day)}T${hh}:${mm}`;
}

/** Calendar days from `from` to `to` (their time parts are ignored). */
export function calendarDaysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

/** Moves the date part by `days`, keeping the time part. */
export function addCalendarDays(value: string, days: number): string {
  return formatDay(dayNumber(value) + days) + value.slice(10);
}

/**
 * End of a range whose start moved from `oldStart` to `newStart`: shifted by the same
 * number of calendar days, keeping its own time of day. A same-day range stays same-day.
 */
export function shiftRangeEnd(oldStart: string, oldEnd: string, newStart: string): string {
  return addCalendarDays(oldEnd, calendarDaysBetween(oldStart, newStart));
}

/**
 * True when the range ends before it starts. A date-only start counts from midnight and a
 * date-only end lasts the whole day, so `2026-12-23T09:00` – `2026-12-23` is a valid range.
 */
export function isRangeReversed(start: string, end: string): boolean {
  const startMinutes = dayNumber(start) * MINUTES_PER_DAY + (minutesOfDay(start) ?? 0);
  const endMinutes = dayNumber(end) * MINUTES_PER_DAY + (minutesOfDay(end) ?? MINUTES_PER_DAY - 1);
  return endMinutes < startMinutes;
}

/**
 * End of a range whose start moved to `newStart`, keeping the range's length — to the
 * minute when start and end both have a time, otherwise in whole days. Returns null when
 * no sensible end remains (the range was already reversed, or mixing dates with and
 * without time leaves the end before the new start).
 */
export function moveRangeEnd(
  oldStart: string | null,
  oldEnd: string,
  newStart: string,
): string | null {
  if (!oldStart || isRangeReversed(oldStart, oldEnd)) return null;

  const oldStartMinutes = minutesOfDay(oldStart);
  const oldEndMinutes = minutesOfDay(oldEnd);
  const newStartMinutes = minutesOfDay(newStart);
  if (oldStartMinutes !== null && oldEndMinutes !== null && newStartMinutes !== null) {
    const duration =
      calendarDaysBetween(oldStart, oldEnd) * MINUTES_PER_DAY + oldEndMinutes - oldStartMinutes;
    return formatMinutes(dayNumber(newStart) * MINUTES_PER_DAY + newStartMinutes + duration);
  }

  const shifted = shiftRangeEnd(oldStart, oldEnd, newStart);
  return isRangeReversed(newStart, shifted) ? null : shifted;
}
