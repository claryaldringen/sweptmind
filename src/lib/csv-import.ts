import { isRealCalendarDate } from "@/domain/services/task-date";

export interface ParsedCSV {
  headers: string[];
  rows: Record<string, string>[];
}

export interface MappedTask {
  title: string;
  dueDate: string | null;
  /**
   * The due date as written in the file when it could not be understood — the task is
   * imported without a date and the importer can tell the user which rows that concerns.
   */
  invalidDueDate: string | null;
  isCompleted: boolean;
  notes: string | null;
  listName: string | null;
}

/**
 * Parse CSV text into headers and rows.
 * Auto-detects comma vs semicolon separator.
 * Supports quoted fields with escaped quotes.
 */
export function parseCSV(text: string): ParsedCSV {
  const lines = splitCSVLines(text);
  if (lines.length === 0) return { headers: [], rows: [] };

  const separator = detectSeparator(lines[0]);
  const headers = parseLine(lines[0], separator);

  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    const values = parseLine(line, separator);
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = values[j] ?? "";
    }
    rows.push(row);
  }

  return { headers, rows };
}

function splitCSVLines(text: string): string[] {
  const lines: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      lines.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

function detectSeparator(headerLine: string): string {
  const commaCount = (headerLine.match(/,/g) ?? []).length;
  const semicolonCount = (headerLine.match(/;/g) ?? []).length;
  return semicolonCount > commaCount ? ";" : ",";
}

function parseLine(line: string, separator: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === separator) {
        fields.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
  }
  fields.push(current.trim());
  return fields;
}

const SUBJECT_ALIASES = ["subject", "předmět", "task", "title", "úkol", "název"];
const DUE_DATE_ALIASES = ["due date", "datum splnění", "deadline", "termín"];
const STATUS_ALIASES = ["status", "stav", "% complete"];
const NOTES_ALIASES = ["notes", "poznámky", "body", "description", "popis"];
const CATEGORY_ALIASES = ["categories", "kategorie", "category", "seznam", "list"];

function findColumn(row: Record<string, string>, aliases: string[]): string | undefined {
  for (const key of Object.keys(row)) {
    const lower = key.toLowerCase().trim();
    if (aliases.includes(lower)) return row[key];
  }
  return undefined;
}

const TIME_PART = String.raw`(?:[T ]+(\d{1,2}):(\d{2})(?::\d{2})?(?:\.\d+)?\s*([AaPp])?\.?[Mm]?\.?)?`;
const ISO_DATE = new RegExp(String.raw`^(\d{4})-(\d{1,2})-(\d{1,2})${TIME_PART}$`);
const SLASH_DATE = new RegExp(String.raw`^(\d{1,2})/(\d{1,2})/(\d{4})${TIME_PART}$`);
const DOTTED_DATE = new RegExp(String.raw`^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})${TIME_PART}$`);

function toTaskDate(
  year: string,
  month: string,
  day: string,
  hours?: string,
  minutes?: string,
  meridiem?: string,
): string | null {
  if (!isRealCalendarDate(Number(year), Number(month), Number(day))) return null;
  const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  if (hours === undefined || minutes === undefined) return date;

  let hour = Number(hours);
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem.toLowerCase() === "p" ? 12 : 0);
  }
  if (hour > 23 || Number(minutes) > 59) return null;
  return `${date}T${String(hour).padStart(2, "0")}:${minutes}`;
}

/**
 * Parse a date from a CSV export to the app's format: "YYYY-MM-DD", or "YYYY-MM-DDTHH:mm"
 * when the value carries a time. Returns null for anything that is not a real date.
 *
 * - `YYYY-MM-DD` (ISO), optionally with a time
 * - `D.M.YYYY` — always day first
 * - `MM/DD/YYYY` (US) — read as `DD/MM/YYYY` when the first number cannot be a month
 */
export function parseDate(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const iso = ISO_DATE.exec(trimmed);
  if (iso) {
    const [, y, m, d, hh, mm, meridiem] = iso;
    return toTaskDate(y, m, d, hh, mm, meridiem);
  }

  const slash = SLASH_DATE.exec(trimmed);
  if (slash) {
    const [, first, second, y, hh, mm, meridiem] = slash;
    const dayFirst = Number(first) > 12;
    return dayFirst
      ? toTaskDate(y, second, first, hh, mm, meridiem)
      : toTaskDate(y, first, second, hh, mm, meridiem);
  }

  const dotted = DOTTED_DATE.exec(trimmed);
  if (dotted) {
    const [, d, m, y, hh, mm, meridiem] = dotted;
    return toTaskDate(y, m, d, hh, mm, meridiem);
  }

  return null;
}

const COMPLETED_VALUES = ["completed", "dokončeno", "dokončený", "hotovo", "done"];

/**
 * Map an Outlook CSV row to a task import object.
 * Column matching is case-insensitive.
 */
export function mapOutlookTaskRow(row: Record<string, string>): MappedTask | null {
  const title = findColumn(row, SUBJECT_ALIASES);
  if (!title?.trim()) return null;

  const dueDateRaw = findColumn(row, DUE_DATE_ALIASES) ?? "";
  const statusRaw = findColumn(row, STATUS_ALIASES) ?? "";
  const notesRaw = findColumn(row, NOTES_ALIASES) ?? "";
  const categoryRaw = findColumn(row, CATEGORY_ALIASES) ?? "";

  // % Complete column: "100" means completed
  const isPercentComplete = statusRaw.trim() === "100";
  const isCompletedByStatus = COMPLETED_VALUES.includes(statusRaw.trim().toLowerCase());

  const dueDate = parseDate(dueDateRaw);

  return {
    title: title.trim(),
    dueDate,
    invalidDueDate: dueDate === null && dueDateRaw.trim() ? dueDateRaw.trim() : null,
    isCompleted: isCompletedByStatus || isPercentComplete,
    notes: notesRaw.trim() || null,
    listName: categoryRaw.trim() || null,
  };
}
