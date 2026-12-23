/**
 * Detect time conflicts between tasks with overlapping time ranges.
 * A conflict only occurs when both tasks have a location and those locations differ
 * (i.e. the user would need to be in two places at once).
 * Considers:
 * - Time-based tasks (dueDate containing "T") — compared by exact time range
 * - Date-range tasks (dueDate + dueDateEnd, both date-only) — compared by day overlap
 * Tasks without dueDateEnd are treated as:
 * - 1-hour duration for time-based tasks
 * - single-day for date-only tasks
 * Start and end may differ in kind: a date-only start begins at 00:00, a date-only end
 * lasts until the end of that day.
 * Returns a Set of task IDs that have at least one conflict.
 */
const HOUR_MS = 60 * 60 * 1000;

/** A date-only value starts at 00:00 of that day. */
function startOf(value: string): number {
  return new Date(value.includes("T") ? value : `${value}T00:00:00`).getTime();
}

/** A date-only end is inclusive — it lasts until the end of that day. */
function endOf(value: string): number {
  return new Date(value.includes("T") ? value : `${value}T23:59:59.999`).getTime();
}

export function detectTimeConflicts(
  tasks: Array<{
    id: string;
    dueDate: string | null;
    dueDateEnd: string | null;
    isCompleted: boolean;
    locationId: string | null;
  }>,
): Set<string> {
  const conflicting = new Set<string>();

  // Filter to incomplete tasks with dueDate
  const eligible = tasks.filter((t) => !t.isCompleted && t.dueDate != null);

  if (eligible.length < 2) return conflicting;

  // Build intervals in milliseconds; tasks whose dates cannot be read are left out
  const intervals = eligible.flatMap((t) => {
    const hasTime = t.dueDate!.includes("T");
    const start = startOf(t.dueDate!);
    if (Number.isNaN(start)) return [];

    // Without an end: 1 hour for a task with a time, the whole day for a date-only one
    const defaultEnd = hasTime ? start + HOUR_MS : endOf(t.dueDate!);
    // Start and end may differ in kind (date-only start with a timed end, or the reverse)
    let end = t.dueDateEnd ? endOf(t.dueDateEnd) : defaultEnd;
    if (Number.isNaN(end) || end <= start) end = defaultEnd;

    return [{ start, end, id: t.id, locationId: t.locationId }];
  });

  // Sort by start time for efficient sweep
  intervals.sort((a, b) => a.start - b.start);

  // Sweep: compare each interval with subsequent ones
  for (let i = 0; i < intervals.length; i++) {
    for (let j = i + 1; j < intervals.length; j++) {
      // Since sorted by start, if j.start >= i.end, no more overlaps for i
      if (intervals[j].start >= intervals[i].end) break;
      // Conflict only when both have a location and they differ
      const a = intervals[i];
      const b = intervals[j];
      if (!a.locationId || !b.locationId || a.locationId === b.locationId) continue;
      conflicting.add(a.id);
      conflicting.add(b.id);
    }
  }

  return conflicting;
}
