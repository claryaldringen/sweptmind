import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  getDay,
  format,
  lastDayOfMonth,
  parseISO,
} from "date-fns";

interface RecurrenceDaily {
  type: "DAILY";
  interval: number;
}

interface RecurrenceWeekly {
  type: "WEEKLY";
  interval: number;
  days: number[]; // 0=Sun, 1=Mon, ..., 6=Sat
}

interface RecurrenceMonthly {
  type: "MONTHLY";
  interval: number;
  /** Day of the month the series belongs to (29–31), kept across shorter months. */
  anchorDay?: number;
}

interface RecurrenceMonthlyLast {
  type: "MONTHLY_LAST";
  interval: number;
}

interface RecurrenceYearly {
  type: "YEARLY";
  interval: number;
  /** Day of the month the series belongs to (29 for Feb 29), kept across non-leap years. */
  anchorDay?: number;
}

export type Recurrence =
  | RecurrenceDaily
  | RecurrenceWeekly
  | RecurrenceMonthly
  | RecurrenceMonthlyLast
  | RecurrenceYearly;

/**
 * "N" or "N:D" after MONTHLY:/YEARLY: — the interval and, optionally, the anchor day of
 * the month (see [withRecurrenceAnchor]).
 */
function parseIntervalAndAnchor(rest: string): { interval: number; anchorDay?: number } | null {
  const parts = rest.split(":");
  if (parts.length > 2) return null;
  const interval = Number(parts[0]);
  if (!Number.isInteger(interval) || interval < 1) return null;
  if (parts.length === 1) return { interval };
  const anchorDay = Number(parts[1]);
  if (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) return null;
  return { interval, anchorDay };
}

export function parseRecurrence(recurrence: string): Recurrence | null {
  if (!recurrence) return null;

  // DAILY or DAILY:N
  if (recurrence === "DAILY") return { type: "DAILY", interval: 1 };
  if (recurrence.startsWith("DAILY:")) {
    const n = Number(recurrence.slice(6));
    if (!Number.isInteger(n) || n < 1) return null;
    return { type: "DAILY", interval: n };
  }

  // MONTHLY_LAST or MONTHLY_LAST:N (check before MONTHLY to avoid prefix collision)
  if (recurrence === "MONTHLY_LAST") return { type: "MONTHLY_LAST", interval: 1 };
  if (recurrence.startsWith("MONTHLY_LAST:")) {
    const n = Number(recurrence.slice(13));
    if (!Number.isInteger(n) || n < 1) return null;
    return { type: "MONTHLY_LAST", interval: n };
  }

  // MONTHLY, MONTHLY:N or MONTHLY:N:D (D = anchor day of the month)
  if (recurrence === "MONTHLY") return { type: "MONTHLY", interval: 1 };
  if (recurrence.startsWith("MONTHLY:")) {
    const rest = parseIntervalAndAnchor(recurrence.slice(8));
    return rest && { type: "MONTHLY", ...rest };
  }

  // YEARLY, YEARLY:N or YEARLY:N:D (D = anchor day of the month, 29 for Feb 29)
  if (recurrence === "YEARLY") return { type: "YEARLY", interval: 1 };
  if (recurrence.startsWith("YEARLY:")) {
    const rest = parseIntervalAndAnchor(recurrence.slice(7));
    return rest && { type: "YEARLY", ...rest };
  }

  // WEEKLY:days or WEEKLY:N:days
  if (recurrence.startsWith("WEEKLY:")) {
    const rest = recurrence.slice(7);
    if (!rest) return null;

    // Check for WEEKLY:N:days format (two colon-separated segments)
    const colonIndex = rest.indexOf(":");
    let interval = 1;
    let daysStr = rest;

    if (colonIndex !== -1) {
      const maybeInterval = Number(rest.slice(0, colonIndex));
      if (Number.isInteger(maybeInterval) && maybeInterval >= 1) {
        interval = maybeInterval;
        daysStr = rest.slice(colonIndex + 1);
      }
    }

    if (!daysStr) return null;
    const days = daysStr.split(",").map(Number);
    if (days.some((d) => isNaN(d) || d < 0 || d > 6)) return null;
    if (days.length === 0) return null;
    return { type: "WEEKLY", interval, days: [...new Set(days)].sort((a, b) => a - b) };
  }

  return null;
}

/**
 * Compute the first occurrence date from today (including today if it matches).
 * Used when recurrence is set and dueDate is missing or past. `todayStr` is the user's
 * local date (YYYY-MM-DD).
 */
export function computeFirstOccurrence(recurrence: string, todayStr: string): string | null {
  const parsed = parseRecurrence(recurrence);
  if (!parsed) return null;

  const [y, m, d] = todayStr.slice(0, 10).split("-").map(Number);
  const today = new Date(y, m - 1, d);

  switch (parsed.type) {
    case "DAILY":
      return todayStr;

    case "WEEKLY": {
      const currentDay = getDay(today);
      const todayOrLater = parsed.days.find((d) => d >= currentDay);
      if (todayOrLater !== undefined) {
        return format(addDays(today, todayOrLater - currentDay), "yyyy-MM-dd");
      }
      return format(addDays(today, 7 - currentDay + parsed.days[0]), "yyyy-MM-dd");
    }

    case "MONTHLY":
      return todayStr;

    case "MONTHLY_LAST": {
      const lastDay = lastDayOfMonth(today);
      if (today.getDate() === lastDay.getDate()) return todayStr;
      return format(lastDay, "yyyy-MM-dd");
    }

    case "YEARLY":
      return todayStr;
  }
}

/**
 * Due date for a task whose recurrence was just set: the first occurrence on or after its
 * current due date (today when it has none or it's past). `fromToday` counts from today
 * instead — for editing an existing recurrence, where the due date only reflects the old
 * pattern. Keeps the time of day and shifts the end of a date range by the same number
 * of days.
 */
export function alignDueDateToRecurrence(
  recurrence: string,
  current: { dueDate: string | null; dueDateEnd: string | null },
  today: string,
  { fromToday = false }: { fromToday?: boolean } = {},
): { dueDate: string; dueDateEnd: string | null } | null {
  const currentDate = current.dueDate?.slice(0, 10) ?? null;
  const base = !fromToday && currentDate && currentDate >= today ? currentDate : today;
  const date = computeFirstOccurrence(recurrence, base);
  if (!date) return null;

  const time = current.dueDate?.slice(10) ?? ""; // "T09:00" or ""
  let dueDateEnd = current.dueDateEnd;
  if (dueDateEnd && currentDate) {
    const shift = differenceInCalendarDays(parseISO(date), parseISO(currentDate));
    const endDate = addDays(parseISO(dueDateEnd.slice(0, 10)), shift);
    dueDateEnd = format(endDate, "yyyy-MM-dd") + dueDateEnd.slice(10);
  }
  return { dueDate: date + time, dueDateEnd };
}

/** Days of the week (0=Sun … 6=Sat) in display order for a week starting on `weekStartsOn`. */
export function orderedWeekdays(weekStartsOn: number = 0): number[] {
  return Array.from({ length: 7 }, (_, i) => (weekStartsOn + i) % 7);
}

/**
 * Format a recurrence string into a human-readable label.
 * Pure function — all translated strings are passed as parameters.
 */
export function formatRecurrenceLabel(
  recurrence: string | null,
  labels: {
    everyDay: string;
    everyNDays: (n: number) => string;
    everyNWeeks: (n: number) => string;
    everyMonth: string;
    everyNMonths: (n: number) => string;
    everyLastDay: string;
    everyYear: string;
    everyNYears: (n: number) => string;
    daysShort: string[];
    /** First day of the week for listing days (1 = Monday); Sunday by default. */
    weekStartsOn?: number;
  },
): string | null {
  if (!recurrence) return null;
  const parsed = parseRecurrence(recurrence);
  if (!parsed) return null;

  switch (parsed.type) {
    case "DAILY":
      return parsed.interval === 1 ? labels.everyDay : labels.everyNDays(parsed.interval);

    case "WEEKLY": {
      const daysLabel =
        parsed.days.length === 7
          ? labels.everyDay
          : orderedWeekdays(labels.weekStartsOn)
              .filter((d) => parsed.days.includes(d))
              .map((d) => labels.daysShort[d])
              .join(", ");
      if (parsed.interval === 1) return daysLabel;
      return `${labels.everyNWeeks(parsed.interval)}: ${daysLabel}`;
    }

    case "MONTHLY":
      return parsed.interval === 1 ? labels.everyMonth : labels.everyNMonths(parsed.interval);

    case "MONTHLY_LAST": {
      if (parsed.interval === 1) return labels.everyLastDay;
      // Lowercase only the first letter — German capitalizes nouns ("letzter Tag im Monat")
      const lastDay = labels.everyLastDay.charAt(0).toLowerCase() + labels.everyLastDay.slice(1);
      return `${labels.everyNMonths(parsed.interval)}, ${lastDay}`;
    }

    case "YEARLY":
      return parsed.interval === 1 ? labels.everyYear : labels.everyNYears(parsed.interval);
  }
}

/**
 * Stores the day of the month a monthly/yearly series belongs to in the recurrence itself
 * ("MONTHLY:1:31", "YEARLY:1:29"), so it survives shorter months: Jan 31 → Feb 28 → Mar 31
 * instead of staying on the 28th. Only days that can be clamped need it (29–31 monthly,
 * Feb 29 yearly); any other due date returns the plain form. Other recurrences are
 * returned unchanged.
 */
export function withRecurrenceAnchor(recurrence: string, dueDate: string | null): string {
  const parsed = parseRecurrence(recurrence);
  if (!parsed || (parsed.type !== "MONTHLY" && parsed.type !== "YEARLY")) return recurrence;

  const [, month, day] = (dueDate ?? "").slice(0, 10).split("-").map(Number);
  const needsAnchor = parsed.type === "MONTHLY" ? day >= 29 : month === 2 && day === 29;
  if (needsAnchor) return `${parsed.type}:${parsed.interval}:${day}`;
  return parsed.interval === 1 ? parsed.type : `${parsed.type}:${parsed.interval}`;
}

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/**
 * The day of the month a monthly/yearly series aims for. The stored anchor counts only
 * while the date still sits on it (or on its clamp in a shorter month) — after the user
 * moves the due date elsewhere, the series follows the new day.
 */
function anchorDayOf(parsed: Recurrence, date: Date): number {
  const day = date.getDate();
  if (parsed.type !== "MONTHLY" && parsed.type !== "YEARLY") return day;
  const anchor = parsed.anchorDay;
  if (!anchor) return day;
  return day === Math.min(anchor, daysInMonth(date.getFullYear(), date.getMonth())) ? anchor : day;
}

/** `months` later on `anchorDay`, clamped to the length of the target month. */
function addMonthsOnDay(date: Date, months: number, anchorDay: number): Date {
  const first = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const day = Math.min(anchorDay, daysInMonth(first.getFullYear(), first.getMonth()));
  return new Date(first.getFullYear(), first.getMonth(), day);
}

/** Monday-based weekday (0 = Mon … 6 = Sun) of a 0=Sun…6=Sat day. */
function mondayIndex(day: number): number {
  return (day + 6) % 7;
}

function advance(parsed: Recurrence, date: Date, anchorDay: number): Date {
  switch (parsed.type) {
    case "DAILY":
      return addDays(date, parsed.interval);

    case "WEEKLY": {
      // Weeks run Monday–Sunday (the RRULE default, WKST=MO — what Google Calendar gets),
      // so "every 2 weeks on Sun+Mon" pairs the Monday with the Sunday of the same week.
      const currentDay = mondayIndex(getDay(date));
      const days = parsed.days.map(mondayIndex).sort((a, b) => a - b);
      const laterThisWeek = days.find((d) => d > currentDay);
      if (laterThisWeek !== undefined) {
        // Still within same week cycle — no interval skip
        return addDays(date, laterThisWeek - currentDay);
      }
      // Wrap to first day of next cycle — skip (interval - 1) extra weeks
      return addDays(date, 7 - currentDay + days[0] + (parsed.interval - 1) * 7);
    }

    case "MONTHLY":
      return addMonthsOnDay(date, parsed.interval, anchorDay);

    case "MONTHLY_LAST":
      return lastDayOfMonth(addMonths(date, parsed.interval));

    case "YEARLY":
      return addMonthsOnDay(date, parsed.interval * 12, anchorDay);
  }
}

function splitDueDate(dueDate: string): { date: Date; timeSuffix: string } {
  const [year, month, day] = dueDate.slice(0, 10).split("-").map(Number);
  return { date: new Date(year, month - 1, day), timeSuffix: dueDate.slice(10) };
}

/**
 * The next occurrence after `dueDate` that falls after `today` — or on it, with
 * `includeToday` — skipping occurrences already in the past. Keeps the time of day.
 * The day of the month the series started on is kept across the skipped occurrences
 * (Jan 31 → Mar 31, not Mar 28 by way of February).
 */
export function nextOccurrenceFrom(
  recurrence: string,
  dueDate: string,
  today: string,
  { includeToday = false }: { includeToday?: boolean } = {},
): string | null {
  if (!dueDate) return null;
  const parsed = parseRecurrence(recurrence);
  if (!parsed) return null;

  const isPast = (value: string) => (includeToday ? value < today : value <= today);
  const { date, timeSuffix } = splitDueDate(dueDate);
  const anchorDay = anchorDayOf(parsed, date);
  let next = advance(parsed, date, anchorDay);
  // A bounded loop: daily recurrence a few years overdue is still well under the cap
  for (let i = 0; isPast(format(next, "yyyy-MM-dd")) && i < 5000; i++) {
    next = advance(parsed, next, anchorDay);
  }
  return format(next, "yyyy-MM-dd") + timeSuffix;
}

/**
 * The occurrence right after `currentDueDate`. Monthly and yearly series keep the anchor
 * day stored in the recurrence ("MONTHLY:1:31"); without one, a date clamped by a shorter
 * month stays on the shorter day, because the original day is not known.
 */
export function computeNextDueDate(recurrence: string, currentDueDate: string): string | null {
  if (!currentDueDate) return null;

  const parsed = parseRecurrence(recurrence);
  if (!parsed) return null;

  const { date, timeSuffix } = splitDueDate(currentDueDate);
  const next = advance(parsed, date, anchorDayOf(parsed, date));
  return format(next, "yyyy-MM-dd") + timeSuffix;
}
