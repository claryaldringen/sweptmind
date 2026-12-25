/**
 * Shared visibility logic for tasks.
 *
 * Rules:
 * 1. No dueDate and no reminderAt → always visible (returns null)
 * 2. dueDate date-only (YYYY-MM-DD) → visible on that day
 * 3. dueDate with time (YYYY-MM-DDTHH:mm) → visible the day before
 * 4. reminderAt set → overrides rules 2+3, visible from that date
 * 5. recurrence set + dueDate null/past → visible from next occurrence
 */

import { computeFirstOccurrence } from "./recurrence";
import { dayBefore } from "./task-date";

export interface VisibilityTask {
  dueDate: string | null;
  reminderAt: string | null;
  isCompleted: boolean;
  recurrence?: string | null;
  blockedByTaskId?: string | null;
  blockedByTaskIsCompleted?: boolean | null;
}

/**
 * Returns the YYYY-MM-DD date when the task should become visible, or null (always visible).
 * `today` is the user's local date (YYYY-MM-DD) — never the server's UTC date.
 */
export function getVisibleDate(task: VisibilityTask, today: string): string | null {
  if (task.reminderAt) {
    // A reminder is a day; a stray time (older API clients) must not hide the task on that day
    return task.reminderAt.slice(0, 10);
  }

  // For recurring tasks with null or past dueDate, compute effective visible date
  if (task.recurrence) {
    if (!task.dueDate || task.dueDate.slice(0, 10) < today) {
      const nextOccurrence = computeFirstOccurrence(task.recurrence, today);
      if (nextOccurrence) return nextOccurrence;
    }
  }

  return computeDefaultReminder(task.dueDate);
}

/**
 * Computes the default reminderAt from a dueDate (called automatically when dueDate changes):
 * a due date with a time shows the day before, a date-only one on that day.
 */
export function computeDefaultReminder(dueDate: string | null): string | null {
  if (!dueDate) return null;
  return dueDate.includes("T") ? dayBefore(dueDate) : dueDate;
}

function isBlocked(task: VisibilityTask): boolean {
  return !!task.blockedByTaskId && task.blockedByTaskIsCompleted === false;
}

/**
 * Sort comparator for the "Future" section: dated tasks first (by date),
 * tasks blocked by an incomplete task after them. Undated tasks go last within each group.
 */
export function compareFutureTasks(a: VisibilityTask, b: VisibilityTask): number {
  const blockedDiff = Number(isBlocked(a)) - Number(isBlocked(b));
  if (blockedDiff !== 0) return blockedDiff;

  const dateA = a.dueDate ?? a.reminderAt;
  const dateB = b.dueDate ?? b.reminderAt;
  if (dateA && dateB) return dateA.localeCompare(dateB);
  if (dateA) return -1;
  if (dateB) return 1;
  return 0;
}

/**
 * Returns true if the task should NOT be visible yet (it's a future task).
 * `today` is the user's local date (YYYY-MM-DD) — never the server's UTC date.
 */
export function isFutureTask(task: VisibilityTask, today: string): boolean {
  if (task.isCompleted) return false;

  // Blocked by an incomplete task → future
  if (isBlocked(task)) return true;

  const visibleDate = getVisibleDate(task, today);
  if (!visibleDate) return false;
  return visibleDate > today;
}
