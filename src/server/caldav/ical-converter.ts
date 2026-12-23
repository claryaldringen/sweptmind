import type { Task } from "@/domain/entities/task";
import type { VeventTaskData } from "@/domain/entities/calendar";
import {
  addDaysNaive,
  dueDateEndFromCalendar,
  shiftNaive,
  taskCalendarRange,
  zonedToUtc,
} from "@/domain/services/calendar-time";
import {
  COMPLETED_PREFIX,
  recurrenceToRrule as recurrenceToRruleLines,
  rruleToRecurrence as rruleLinesToRecurrence,
  stripCompletedPrefix,
} from "@/domain/services/google-event-mapping";
import {
  isValidTimeZone,
  resolveTimeZone,
  toLocalDateTime,
} from "@/domain/services/task-notifications";
export type { VeventTaskData };

export interface IcalOptions {
  /** The user's IANA time zone — task times are wall-clock times in it. */
  timeZone?: string | null;
}

/** Marks a finished task for our own round trip; clients ignore it. */
const COMPLETED_PROPERTY = "X-SWEPTMIND-COMPLETED";
const MAX_LINE_OCTETS = 75;

/** SweptMind recurrence → RRULE value (without the "RRULE:" prefix). */
export function recurrenceToRrule(recurrence: string | null): string | null {
  if (!recurrence) return null;
  const lines = recurrenceToRruleLines(recurrence);
  return lines ? lines[0].slice("RRULE:".length) : null;
}

/**
 * RRULE → SweptMind recurrence; null when SweptMind can't express the rule. `startDate` is
 * the first occurrence — a rule without BYDAY repeats on its weekday.
 */
export function rruleToRecurrence(rrule: string, startDate?: string | null): string | null {
  const line = /^RRULE:/i.test(rrule) ? rrule : `RRULE:${rrule}`;
  return rruleLinesToRecurrence([line], startDate ?? "1970-01-01");
}

function compactDate(date: string): string {
  return date.slice(0, 10).replace(/-/g, "");
}

function compactDateTime(naive: string): string {
  return `${compactDate(naive)}T${naive.slice(11, 13)}${naive.slice(14, 16)}00`;
}

function utcStamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

/** RFC 5545 §3.3.11: backslash, semicolon, comma and line breaks are escaped. */
function escapeIcalText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

function unescapeIcalText(text: string): string {
  // One pass, so that an escaped backslash followed by "n" doesn't turn into a line break
  return text.replace(/\\([\\;,nN])/g, (_, char: string) =>
    char === "n" || char === "N" ? "\n" : char,
  );
}

/** RFC 5545 §3.1: lines longer than 75 octets continue on the next line after a space. */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= MAX_LINE_OCTETS) return line;

  const parts: string[] = [];
  let current = "";
  let octets = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    // Continuation lines start with a space that counts towards their length
    const limit = parts.length === 0 ? MAX_LINE_OCTETS : MAX_LINE_OCTETS - 1;
    if (octets + size > limit) {
      parts.push(current);
      current = "";
      octets = 0;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

export function taskToVevent(task: Task, icalUid: string, options: IcalOptions = {}): string {
  const timeZone = resolveTimeZone(options.timeZone);
  const rrule = recurrenceToRrule(task.recurrence);

  const lines: string[] = ["BEGIN:VEVENT"];
  lines.push(`UID:${escapeIcalText(icalUid)}`);
  lines.push(
    `SUMMARY:${escapeIcalText(task.isCompleted ? COMPLETED_PREFIX + task.title : task.title)}`,
  );

  if (task.notes) {
    lines.push(`DESCRIPTION:${escapeIcalText(task.notes)}`);
  }

  if (task.dueDate) {
    const range = taskCalendarRange(task.dueDate, task.dueDateEnd, timeZone);
    if (range.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${compactDate(range.start)}`);
      // A DATE end is exclusive — the day after the last one
      lines.push(`DTEND;VALUE=DATE:${compactDate(addDaysNaive(range.end, 1))}`);
    } else if (rrule) {
      // A series has to stay on its wall-clock time across DST changes → local time + zone
      lines.push(`DTSTART;TZID=${timeZone}:${compactDateTime(range.start)}`);
      lines.push(`DTEND;TZID=${timeZone}:${compactDateTime(range.end)}`);
    } else {
      // A single event is unambiguous in UTC for every client
      lines.push(`DTSTART:${utcStamp(zonedToUtc(range.start, timeZone))}`);
      lines.push(`DTEND:${utcStamp(zonedToUtc(range.end, timeZone))}`);
    }
  }

  // An event has no "completed" status (that's VTODO) — done is the tick in the title
  lines.push("STATUS:CONFIRMED");
  if (task.isCompleted) lines.push(`${COMPLETED_PROPERTY}:TRUE`);

  if (rrule && task.dueDate) lines.push(`RRULE:${rrule}`);

  const modified = utcStamp(task.updatedAt);
  lines.push(`CREATED:${utcStamp(task.createdAt)}`);
  lines.push(`LAST-MODIFIED:${modified}`);
  lines.push(`DTSTAMP:${modified}`);
  lines.push("END:VEVENT");

  return lines.map(foldLine).join("\r\n");
}

/** A whole calendar object around the given VEVENTs. */
export function buildCalendar(vevents: string[], headers: string[] = []): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SweptMind//SweptMind//EN",
    "CALSCALE:GREGORIAN",
    ...headers.map(foldLine),
    ...vevents,
    "END:VCALENDAR",
  ].join("\r\n");
}

interface IcalProperty {
  params: Map<string, string>;
  value: string;
}

/**
 * The properties of the first VEVENT. Folded lines are joined first, and everything
 * outside the event (VTIMEZONE) or nested in it (VALARM) is left out — those components
 * have DTSTART, RRULE and DESCRIPTION of their own.
 */
function firstVeventProperties(ical: string): Map<string, IcalProperty> | null {
  const lines = ical.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const properties = new Map<string, IcalProperty>();
  let inEvent = false;
  let nested = 0;

  for (const line of lines) {
    const upper = line.toUpperCase();
    if (!inEvent) {
      if (upper === "BEGIN:VEVENT") inEvent = true;
      continue;
    }
    if (upper.startsWith("BEGIN:")) {
      nested++;
      continue;
    }
    if (upper.startsWith("END:")) {
      if (nested === 0) return properties;
      nested--;
      continue;
    }
    if (nested > 0) continue;

    // The name and parameters end at the first colon outside a quoted parameter value
    const colon = /^((?:[^":]|"[^"]*")*):/.exec(line);
    if (!colon) continue;
    const [name, ...params] = colon[1].split(";");
    const key = name.toUpperCase();
    if (properties.has(key)) continue;
    properties.set(key, {
      value: line.slice(colon[0].length),
      params: new Map(
        params.map((param) => {
          const eq = param.indexOf("=");
          const value = eq < 0 ? "" : param.slice(eq + 1).replace(/^"|"$/g, "");
          return [param.slice(0, eq < 0 ? undefined : eq).toUpperCase(), value];
        }),
      ),
    });
  }
  return null;
}

/**
 * A DATE or DATE-TIME as the app stores it: local to the user. UTC ("…Z") and times in
 * another zone (TZID) are converted; a floating time is taken as it is.
 */
function parseIcalDate(property: IcalProperty, timeZone: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/i.exec(
    property.value.trim(),
  );
  if (!match) return null;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  if (!match[4]) return date;

  const naive = `${date}T${match[4]}:${match[5]}`;
  if (match[7]) return toLocalDateTime(new Date(`${naive}:00Z`), timeZone).dateTime;
  const tzid = property.params.get("TZID");
  if (tzid && tzid !== timeZone && isValidTimeZone(tzid)) {
    return toLocalDateTime(zonedToUtc(naive, tzid), timeZone).dateTime;
  }
  return naive;
}

/** Minutes of an RFC 5545 DURATION ("PT1H30M", "P1D", "P1W"); null when it can't be read. */
function parseDurationMinutes(value: string): number | null {
  const match = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/i.exec(
    value.trim(),
  );
  if (!match) return null;
  const [, weeks, days, hours, minutes] = match.map((part) => Number(part ?? 0));
  return ((weeks * 7 + days) * 24 + hours) * 60 + minutes;
}

export function veventToTaskData(ical: string, options: IcalOptions = {}): VeventTaskData | null {
  const timeZone = resolveTimeZone(options.timeZone);
  const properties = firstVeventProperties(ical);
  if (!properties) return null;

  const uid = properties.get("UID")?.value.trim();
  const summary = properties.get("SUMMARY")?.value;
  if (!uid || !summary) return null;

  const dtstart = properties.get("DTSTART");
  const dueDate = dtstart ? parseIcalDate(dtstart, timeZone) : null;

  // Where the event ends, of the same kind as its start (an all-day end is exclusive)
  let rangeEnd: string | null = null;
  if (dueDate) {
    const allDay = !dueDate.includes("T");
    const dtend = properties.get("DTEND");
    const duration = properties.get("DURATION");
    let end: string | null = null;
    if (dtend) {
      end = parseIcalDate(dtend, timeZone);
    } else if (duration) {
      const minutes = parseDurationMinutes(duration.value);
      if (minutes !== null) end = shiftNaive(dueDate, minutes);
    }
    if (end && end.includes("T") === !allDay) {
      rangeEnd = allDay ? addDaysNaive(end, -1) : end;
      if (rangeEnd < dueDate) rangeEnd = null;
    }
  }

  const rrule = properties.get("RRULE")?.value;
  const completedByUs = properties.get(COMPLETED_PROPERTY)?.value.toUpperCase() === "TRUE";
  const title = unescapeIcalText(summary);
  const description = properties.get("DESCRIPTION")?.value;

  return {
    title: completedByUs ? stripCompletedPrefix(title) : title,
    notes: description ? unescapeIcalText(description) : null,
    dueDate,
    dueDateEnd: dueDate
      ? dueDateEndFromCalendar({ start: dueDate, end: rangeEnd }, null, timeZone)
      : null,
    rangeEnd,
    // `undefined` = repeats in a way SweptMind can't express
    recurrence: rrule ? (rruleToRecurrence(rrule, dueDate) ?? undefined) : null,
    // COMPLETED is a VTODO status; some clients (and older SweptMind) send it on events
    isCompleted: properties.get("STATUS")?.value.trim().toUpperCase() === "COMPLETED",
    icalUid: unescapeIcalText(uid),
  };
}
