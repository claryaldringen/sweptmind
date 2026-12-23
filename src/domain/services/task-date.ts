/**
 * Task dates are naive local strings: "YYYY-MM-DD", or "YYYY-MM-DDTHH:mm" with a time
 * (seconds are tolerated). No time zone — the day is the user's local day.
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/** True when year/month/day form a real calendar date (no Feb 31, no month 13). */
export function isRealCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Strict "YYYY-MM-DD" naming a real calendar date. */
export function isDateOnlyString(value: string): boolean {
  const match = DATE_ONLY.exec(value);
  return !!match && isRealCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

/** A real date, alone or followed by "T" and a time ("HH:mm" or "HH:mm:ss"). */
export function isTaskDateString(value: string): boolean {
  const [date, time, ...rest] = value.split("T");
  if (rest.length > 0 || !isDateOnlyString(date)) return false;
  return time === undefined || TIME.test(time);
}

/** The calendar day before a "YYYY-MM-DD…" value, as "YYYY-MM-DD". */
export function dayBefore(date: string): string {
  const [year, month, day] = date.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
}
