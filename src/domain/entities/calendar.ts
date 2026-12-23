/** A task as a calendar client sent it (one VEVENT), in the user's local time. */
export interface VeventTaskData {
  icalUid: string;
  title: string;
  notes: string | null;
  /** "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" */
  dueDate: string | null;
  /** The end as the app would store it for a new task (null = none / the default length). */
  dueDateEnd: string | null;
  /** Where the event really ends, of the same kind as `dueDate` (inclusive day); null = not given. */
  rangeEnd: string | null;
  /** `undefined` = the event repeats by a rule SweptMind can't express. */
  recurrence: string | null | undefined;
  /** True when the client marked it done; an event can't say "not done". */
  isCompleted: boolean;
}
