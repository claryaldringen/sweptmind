/**
 * Finds the occurrences of an iCalendar recurrence (RRULE + EXDATE, as Google Calendar and
 * CalDAV clients send it) — including rules a SweptMind recurrence can't express, so an
 * imported series can at least sit on its real next date.
 *
 * Works on calendar days (the time of day never changes within a series).
 */

import { toLocalDateTime, isValidTimeZone } from "./task-notifications";
import { zonedToUtc } from "./calendar-time";

const DAY_MS = 86_400_000;
const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** How far ahead a next occurrence is looked for (covers a rule repeating every 10 years). */
const FORWARD_SCAN_DAYS = 3_700;
/** How far a series is followed from its start to count COUNT or find its last occurrence. */
const FULL_SCAN_DAYS = 40_000;

type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

interface ParsedRule {
  freq: Freq;
  interval: number;
  byDay: { ordinal: number | null; day: number }[] | null;
  byMonthDay: number[] | null;
  byMonth: number[] | null;
  bySetPos: number[] | null;
  weekStart: number;
  count: number | null;
  until: string | null;
}

const KNOWN_PARTS = new Set([
  "FREQ",
  "INTERVAL",
  "BYDAY",
  "BYMONTHDAY",
  "BYMONTH",
  "BYSETPOS",
  "WKST",
  "COUNT",
  "UNTIL",
]);

function intList(value: string | undefined): number[] | null {
  if (!value) return null;
  const list = value.split(",").map(Number);
  return list.every((n) => Number.isInteger(n) && n !== 0) ? list : null;
}

/** Null for a rule with parts this module doesn't understand (BYWEEKNO, FREQ=HOURLY, …). */
function parseRule(rrule: string): ParsedRule | null {
  const parts = new Map<string, string>();
  for (const part of rrule.replace(/^RRULE:/i, "").split(";")) {
    const [key, value] = part.split("=");
    if (key && value !== undefined) parts.set(key.toUpperCase(), value.toUpperCase());
  }
  for (const key of parts.keys()) if (!KNOWN_PARTS.has(key)) return null;

  const freq = parts.get("FREQ");
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") return null;

  const interval = Number(parts.get("INTERVAL") ?? "1");
  if (!Number.isInteger(interval) || interval < 1) return null;

  let byDay: ParsedRule["byDay"] = null;
  if (parts.has("BYDAY")) {
    byDay = [];
    for (const code of parts.get("BYDAY")!.split(",")) {
      const match = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(code);
      if (!match) return null;
      byDay.push({ ordinal: match[1] ? Number(match[1]) : null, day: DAY_CODES.indexOf(match[2]) });
    }
  }

  const byMonthDay = intList(parts.get("BYMONTHDAY"));
  const byMonth = intList(parts.get("BYMONTH"));
  const bySetPos = intList(parts.get("BYSETPOS"));
  if (parts.has("BYMONTHDAY") && !byMonthDay) return null;
  if (parts.has("BYMONTH") && !byMonth) return null;
  if (parts.has("BYSETPOS") && (!bySetPos || freq !== "MONTHLY")) return null;
  // "The 20th Monday of the year" — ordinals are only followed within a month
  if (freq === "YEARLY" && !byMonth && byDay?.some((d) => d.ordinal !== null)) return null;

  const count = parts.has("COUNT") ? Number(parts.get("COUNT")) : null;
  if (count !== null && (!Number.isInteger(count) || count < 1)) return null;

  const weekStart = parts.has("WKST") ? DAY_CODES.indexOf(parts.get("WKST")!) : 1;
  if (weekStart < 0) return null;

  return {
    freq,
    interval,
    byDay,
    byMonthDay,
    byMonth,
    bySetPos,
    weekStart,
    count,
    until: parts.get("UNTIL") ?? null,
  };
}

function toDayNumber(date: string): number {
  return Math.round(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / DAY_MS);
}

function fromDayNumber(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

interface DayParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  daysInMonth: number;
}

function dayParts(dayNumber: number): DayParts {
  const date = new Date(dayNumber * DAY_MS);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  return {
    year,
    month,
    day: date.getUTCDate(),
    weekday: date.getUTCDay(),
    daysInMonth: new Date(Date.UTC(year, month, 0)).getUTCDate(),
  };
}

/** BYDAY / BYMONTHDAY, or the day the series started on when the rule names none. */
function dayMatches(rule: ParsedRule, current: DayParts, start: DayParts): boolean {
  if (rule.byMonthDay) {
    const hit = rule.byMonthDay.some((n) =>
      n > 0 ? current.day === n : current.day === current.daysInMonth + n + 1,
    );
    if (!hit) return false;
  }
  if (rule.byDay) {
    const withOrdinals = rule.freq === "MONTHLY" || rule.freq === "YEARLY";
    const hit = rule.byDay.some(({ ordinal, day }) => {
      if (day !== current.weekday) return false;
      if (ordinal === null || !withOrdinals) return true;
      return ordinal > 0
        ? Math.ceil(current.day / 7) === ordinal
        : Math.ceil((current.daysInMonth - current.day + 1) / 7) === -ordinal;
    });
    if (!hit) return false;
  }
  if (rule.byDay || rule.byMonthDay) return true;
  if (rule.freq === "WEEKLY") return current.weekday === start.weekday;
  if (rule.freq === "MONTHLY" || rule.freq === "YEARLY") return current.day === start.day;
  return true;
}

function matchesRule(rule: ParsedRule, startDay: number, day: number): boolean {
  const start = dayParts(startDay);
  const current = dayParts(day);

  switch (rule.freq) {
    case "DAILY":
      if ((day - startDay) % rule.interval !== 0) return false;
      break;
    case "WEEKLY": {
      const weekOf = (d: number, weekday: number) => d - ((weekday - rule.weekStart + 7) % 7);
      const weeks = (weekOf(day, current.weekday) - weekOf(startDay, start.weekday)) / 7;
      if (weeks % rule.interval !== 0) return false;
      break;
    }
    case "MONTHLY": {
      const months = (current.year - start.year) * 12 + current.month - start.month;
      if (months % rule.interval !== 0) return false;
      break;
    }
    case "YEARLY":
      if ((current.year - start.year) % rule.interval !== 0) return false;
      break;
  }

  if (rule.byMonth) {
    if (!rule.byMonth.includes(current.month)) return false;
  } else if (rule.freq === "YEARLY" && !rule.byMonthDay && current.month !== start.month) {
    return false;
  }

  if (!dayMatches(rule, current, start)) return false;

  if (rule.bySetPos) {
    // "The last working day of the month": the n-th of the days the rule picks in the month
    const first = day - current.day + 1;
    const candidates: number[] = [];
    for (let d = first; d < first + current.daysInMonth; d++) {
      if (dayMatches(rule, dayParts(d), start)) candidates.push(d);
    }
    const picked = rule.bySetPos.map((pos) =>
      pos > 0 ? candidates[pos - 1] : candidates[candidates.length + pos],
    );
    if (!picked.includes(day)) return false;
  }
  return true;
}

/** Local date-time of an iCalendar DATE-TIME value ("20260131T225959Z", with a TZID or floating). */
function icalValueToLocal(value: string, tzid: string | null, timeZone: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/i.exec(value.trim());
  if (!match) return null;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  if (!match[4]) return date;
  const naive = `${date}T${match[4]}:${match[5]}`;
  if (match[7])
    return toLocalDateTime(new Date(`${naive}:${match[6] ?? "00"}Z`), timeZone).dateTime;
  if (tzid && tzid !== timeZone && isValidTimeZone(tzid)) {
    return toLocalDateTime(zonedToUtc(naive, tzid), timeZone).dateTime;
  }
  return naive;
}

/** Local dates removed from the series by EXDATE lines. */
function excludedDates(lines: string[], timeZone: string): Set<string> {
  const excluded = new Set<string>();
  for (const line of lines) {
    if (!/^EXDATE[;:]/i.test(line)) continue;
    const colon = line.indexOf(":");
    const tzid = /;TZID=([^;:]+)/i.exec(line.slice(0, colon))?.[1] ?? null;
    for (const value of line.slice(colon + 1).split(",")) {
      const local = icalValueToLocal(value, tzid, timeZone);
      if (local) excluded.add(local.slice(0, 10));
    }
  }
  return excluded;
}

export interface SeriesPosition {
  /** The occurrence the task belongs on: the first one on or after the floor, else the last one. */
  date: string;
  /** Nothing follows this occurrence (UNTIL / COUNT reached), so the task doesn't repeat. */
  isLast: boolean;
}

/**
 * Where a recurring series stands on `floorDate` ("YYYY-MM-DD"). `start` is the series'
 * first occurrence as a naive local date or date-time in `timeZone`. Null when the rule
 * can't be followed or has no occurrence at all.
 */
export function resolveSeries(
  recurrenceLines: string[] | undefined,
  start: string,
  timeZone: string,
  floorDate: string,
): SeriesPosition | null {
  const rruleLine = recurrenceLines?.find((line) => /^RRULE:/i.test(line));
  if (!rruleLine || !start) return null;
  const rule = parseRule(rruleLine);
  if (!rule) return null;

  const startDay = toDayNumber(start);
  const floorDay = toDayNumber(floorDate);
  const excluded = excludedDates(recurrenceLines ?? [], timeZone);

  let untilDay = Infinity;
  if (rule.until) {
    const until = icalValueToLocal(rule.until, null, timeZone);
    if (!until) return null;
    untilDay = toDayNumber(until);
    // An UNTIL earlier in the day than the occurrence leaves that day out
    if (until.includes("T") && start.includes("T") && start.slice(11, 16) > until.slice(11, 16)) {
      untilDay -= 1;
    }
  }

  // The start counts as an occurrence even where the rule itself wouldn't pick that day
  const inRule = (day: number) => day === startDay || matchesRule(rule, startDay, day);
  const kept = (day: number) => !excluded.has(fromDayNumber(day));
  const position = (day: number, isLast: boolean) => ({ date: fromDayNumber(day), isLast });

  if (rule.count !== null) {
    // COUNT is counted from the start, exclusions included
    let seen = 0;
    let last: number | null = null;
    let first: number | null = null;
    const scanEnd = Math.min(untilDay, startDay + FULL_SCAN_DAYS);
    for (let day = startDay; day <= scanEnd && seen < rule.count; day++) {
      if (!inRule(day)) continue;
      seen++;
      if (!kept(day)) continue;
      if (day < floorDay) last = day;
      else if (first === null) first = day;
      else return position(first, false);
    }
    if (first !== null) return position(first, true);
    return last !== null ? position(last, true) : null;
  }

  const from = Math.max(startDay, floorDay);
  const forwardEnd = Math.min(untilDay, from + FORWARD_SCAN_DAYS);
  let first: number | null = null;
  for (let day = from; day <= forwardEnd; day++) {
    if (!inRule(day) || !kept(day)) continue;
    if (first === null) first = day;
    else return position(first, false);
  }
  if (first !== null) return position(first, untilDay <= forwardEnd);

  // Nothing ahead: the series has ended (or everything ahead is excluded)
  const backFrom = Math.min(floorDay - 1, untilDay);
  for (let day = backFrom; day >= Math.max(startDay, backFrom - FULL_SCAN_DAYS); day--) {
    if (inRule(day) && kept(day)) return position(day, true);
  }
  return null;
}
