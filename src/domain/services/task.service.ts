import type { Task } from "../entities/task";
import type { CreateTaskInput, UpdateTaskInput, ReorderItem } from "../entities/task";
import type {
  ITaskRepository,
  ITaskBatchRepository,
  NewTaskValues,
  PaginationOpts,
} from "../repositories/task.repository";
import type { IListRepository } from "../repositories/list.repository";
import type { IStepRepository } from "../repositories/step.repository";
import type { List } from "../entities/list";
import type { IUserRepository } from "../repositories/user.repository";
import { alignDueDateToRecurrence, nextOccurrenceFrom, withRecurrenceAnchor } from "./recurrence";
import { computeDefaultReminder } from "./task-visibility";
import { resolveTimeZone, toLocalDateTime } from "./task-notifications";
import {
  addCalendarDays,
  calendarDaysBetween,
  isRangeReversed,
  moveRangeEnd,
  shiftRangeEnd,
} from "./task-date-range";
import type { ILocationRepository } from "../repositories/location.repository";
import type { TaskSharingService } from "./task-sharing.service";
import type { ITagRepository } from "../repositories/tag.repository";
import { invalid, notFound } from "../errors";

export interface ImportTaskInput {
  title: string;
  dueDate?: string | null;
  notes?: string | null;
  isCompleted?: boolean | null;
  listName?: string | null;
}

export interface ImportTasksResult {
  importedCount: number;
  createdLists: string[];
}

export type BulkTaskUpdateInput = Pick<
  UpdateTaskInput,
  "listId" | "dueDate" | "dueDateEnd" | "recurrence" | "deviceContext"
>;

function logBackgroundFailure(err: unknown): void {
  console.error("[TaskService] background operation failed:", err);
}

/**
 * Reminder for the next occurrence: a reminder the task already has keeps its distance
 * from the due date (a manually chosen one survives), otherwise the default applies.
 */
function reminderForNextOccurrence(task: Task, nextDueDate: string): string | null {
  if (!task.reminderAt || !task.dueDate) return computeDefaultReminder(nextDueDate);
  return addCalendarDays(task.reminderAt, calendarDaysBetween(task.dueDate, nextDueDate));
}

/** Due date, end of range and reminder of a recurring task moved to `nextDueDate`. */
function occurrenceUpdates(task: Task, nextDueDate: string): Partial<Task> {
  const updates: Partial<Task> = {
    dueDate: nextDueDate,
    reminderAt: reminderForNextOccurrence(task, nextDueDate),
  };
  if (task.dueDate && task.dueDateEnd) {
    updates.dueDateEnd = shiftRangeEnd(task.dueDate, task.dueDateEnd, nextDueDate);
  }
  return updates;
}

export class TaskService {
  constructor(
    private readonly taskRepo: ITaskRepository & ITaskBatchRepository,
    private readonly listRepo: IListRepository | null = null,
    private readonly stepRepo: IStepRepository | null = null,
    private readonly googleCalendarService?: {
      pushTask(userId: string, task: Task): Promise<void>;
      deleteTaskEvent(userId: string, taskId: string): Promise<void>;
    },
    private readonly taskSharingService?: TaskSharingService,
    private readonly tagRepo?: ITagRepository,
    private readonly userRepo?: Pick<IUserRepository, "getTimeZone">,
    private readonly locationRepo?: Pick<ILocationRepository, "findById">,
    /** Removes attachment files from disk; their rows go with the task by cascade. */
    private readonly attachmentFiles?: {
      deleteFilesForTasks(userId: string, taskIds: string[]): Promise<number>;
    },
  ) {}

  /** Runs a side effect (calendar, sharing) without making the caller wait or fail. */
  private background(work: () => Promise<unknown>): void {
    try {
      Promise.resolve(work()).catch(logBackgroundFailure);
    } catch (err) {
      logBackgroundFailure(err);
    }
  }

  private async assertListOwned(listId: string, userId: string): Promise<void> {
    if (!this.listRepo) throw new Error("ListRepository not configured");
    if (!(await this.listRepo.findById(listId, userId))) throw notFound("list");
  }

  private async assertLocationOwned(locationId: string, userId: string): Promise<void> {
    if (!this.locationRepo) throw new Error("LocationRepository not configured");
    if (!(await this.locationRepo.findById(locationId, userId))) {
      throw notFound("location");
    }
  }

  /**
   * `taskId` may wait for `blockerId` only when the blocker is the user's own task and
   * doesn't (directly or through other tasks) wait for `taskId` itself — two tasks
   * blocking each other would both stay hidden forever.
   */
  private async assertCanDependOn(
    taskId: string,
    userId: string,
    blockerId: string,
  ): Promise<void> {
    if (blockerId === taskId) throw invalid("CIRCULAR_DEPENDENCY", "Circular dependency");
    const blocker = await this.taskRepo.findById(blockerId, userId);
    if (!blocker) throw notFound("task", "Blocking task not found");

    const visited = new Set<string>([taskId, blockerId]);
    let currentId = blocker.blockedByTaskId;
    while (currentId) {
      if (visited.has(currentId)) throw invalid("CIRCULAR_DEPENDENCY", "Circular dependency");
      visited.add(currentId);
      const current = await this.taskRepo.findById(currentId, userId);
      currentId = current?.blockedByTaskId ?? null;
    }
  }

  /** Today's date in the user's time zone (the server runs in UTC). */
  private async localToday(userId: string): Promise<string> {
    const timeZone = await this.userRepo?.getTimeZone(userId).catch(() => null);
    return toLocalDateTime(new Date(), resolveTimeZone(timeZone)).date;
  }

  async getByUser(userId: string): Promise<Task[]> {
    return this.taskRepo.findByUser(userId);
  }

  async getActiveByUser(userId: string): Promise<Task[]> {
    return this.taskRepo.findActiveByUser(userId);
  }

  async getCompletedByUser(
    userId: string,
    limit: number,
    offset: number,
  ): Promise<{ tasks: Task[]; hasMore: boolean }> {
    const tasks = await this.taskRepo.findCompletedByUser(userId, limit + 1, offset);
    const hasMore = tasks.length > limit;
    return { tasks: tasks.slice(0, limit), hasMore };
  }

  async getById(id: string, userId: string): Promise<Task | undefined> {
    return this.taskRepo.findById(id, userId);
  }

  async getByList(listId: string, userId: string, opts?: PaginationOpts): Promise<Task[]> {
    return this.taskRepo.findByList(listId, userId, opts);
  }

  async getPlanned(userId: string, opts?: PaginationOpts): Promise<Task[]> {
    return this.taskRepo.findPlanned(userId, opts);
  }

  async getWithLocation(userId: string, opts?: PaginationOpts): Promise<Task[]> {
    return this.taskRepo.findWithLocation(userId, opts);
  }

  async getContextTasks(
    userId: string,
    deviceContext: string | null,
    nearbyLocationIds: string[],
  ): Promise<Task[]> {
    return this.taskRepo.findContextTasks(userId, deviceContext, nearbyLocationIds);
  }

  async create(userId: string, input: CreateTaskInput): Promise<Task> {
    await this.assertListOwned(input.listId, userId);
    if (input.locationId) await this.assertLocationOwned(input.locationId, userId);

    const dueDate = input.dueDate ?? null;
    const dueDateEnd = input.dueDateEnd ?? null;
    if (dueDate && dueDateEnd && isRangeReversed(dueDate, dueDateEnd)) {
      throw invalid("DUE_DATE_END_BEFORE_START", "Due date end is before its start");
    }

    const minSort = await this.taskRepo.findMinSortOrder(input.listId);
    const sortOrder = (minSort ?? 1) - 1;

    const created = await this.taskRepo.create({
      ...(input.id ? { id: input.id } : {}),
      userId,
      listId: input.listId,
      title: input.title,
      notes: input.notes ?? null,
      dueDate,
      dueDateEnd,
      reminderAt: computeDefaultReminder(dueDate),
      locationId: input.locationId ?? null,
      deviceContext: input.deviceContext ?? null,
      sortOrder,
    });

    if (created.dueDate) this.pushToCalendar(userId, created);

    return created;
  }

  /**
   * The column changes an update input means for `task` — shared by `update` and
   * `updateMany`. Ownership of referenced lists, locations and tasks is checked by the
   * callers; `today` is only needed when a recurrence is being set.
   */
  private buildUpdates(task: Task, input: UpdateTaskInput, today: string | null): Partial<Task> {
    const updates: Partial<Task> = {};
    if (input.title != null) updates.title = input.title;
    if (input.notes !== undefined) updates.notes = input.notes ?? null;
    if (input.dueDate !== undefined) {
      updates.dueDate = input.dueDate ?? null;
      // Auto-compute reminderAt when dueDate changes (unless reminderAt is explicitly set)
      if (input.reminderAt === undefined) {
        updates.reminderAt = computeDefaultReminder(updates.dueDate);
      }
    }
    if (input.reminderAt !== undefined) {
      updates.reminderAt = input.reminderAt || null;
    }
    if (input.recurrence !== undefined) {
      updates.recurrence = input.recurrence ?? null;

      // Auto-set dueDate when recurrence is configured and dueDate is missing or past
      if (input.recurrence && input.dueDate === undefined && today) {
        if (!task.dueDate || task.dueDate.slice(0, 10) < today) {
          const aligned = alignDueDateToRecurrence(input.recurrence, task, today);
          if (aligned) {
            updates.dueDate = aligned.dueDate;
            if (input.dueDateEnd === undefined) updates.dueDateEnd = aligned.dueDateEnd;
            updates.reminderAt = computeDefaultReminder(aligned.dueDate);
          }
        }
      }
    }
    if (input.dueDateEnd !== undefined) {
      updates.dueDateEnd = input.dueDateEnd ?? null;
    }
    // Clearing dueDate always clears dueDateEnd (takes precedence over explicit dueDateEnd)
    if (input.dueDate === null) {
      updates.dueDateEnd = null;
    }

    // A range must not end before it starts
    const start = "dueDate" in updates ? updates.dueDate : task.dueDate;
    const end = "dueDateEnd" in updates ? updates.dueDateEnd : task.dueDateEnd;
    if (start && end && isRangeReversed(start, end)) {
      if (input.dueDateEnd != null)
        throw invalid("DUE_DATE_END_BEFORE_START", "Due date end is before its start");
      // The start moved past an end the caller didn't touch — the end moves along
      if ("dueDate" in updates) updates.dueDateEnd = moveRangeEnd(task.dueDate, end, start);
    }

    if (input.listId != null) updates.listId = input.listId;
    if (input.locationId !== undefined) updates.locationId = input.locationId ?? null;
    if (input.locationRadius !== undefined) updates.locationRadius = input.locationRadius ?? null;
    if (input.deviceContext !== undefined) updates.deviceContext = input.deviceContext ?? null;
    if (input.blockedByTaskId !== undefined)
      updates.blockedByTaskId = input.blockedByTaskId ?? null;
    if (input.shareCompletionMode !== undefined)
      updates.shareCompletionMode = input.shareCompletionMode ?? null;
    if (input.shareCompletionAction !== undefined)
      updates.shareCompletionAction = input.shareCompletionAction ?? null;
    if (input.shareCompletionListId !== undefined)
      updates.shareCompletionListId = input.shareCompletionListId ?? null;
    if (input.forceCalendarSync !== undefined)
      updates.forceCalendarSync = input.forceCalendarSync ?? false;
    if (input.skipMissedRecurrence !== undefined)
      updates.skipMissedRecurrence = input.skipMissedRecurrence ?? false;

    // A monthly series set on the 29th–31st (or a yearly one on Feb 29) remembers that day,
    // so a shorter month doesn't pull it to the 28th for good
    const recurrence = "recurrence" in updates ? updates.recurrence : task.recurrence;
    const dueDate = "dueDate" in updates ? updates.dueDate : task.dueDate;
    const dayMoved =
      "dueDate" in updates && updates.dueDate?.slice(0, 10) !== task.dueDate?.slice(0, 10);
    if (recurrence && ("recurrence" in updates || dayMoved)) {
      const anchored = withRecurrenceAnchor(recurrence, dueDate ?? null);
      if (anchored !== task.recurrence) updates.recurrence = anchored;
    }
    return updates;
  }

  /** Today in the user's time zone when the input sets a recurrence that may move the due date. */
  private async todayForRecurrence(userId: string, input: UpdateTaskInput): Promise<string | null> {
    return input.recurrence && input.dueDate === undefined ? this.localToday(userId) : null;
  }

  private pushToCalendar(userId: string, task: Task): void {
    const calendar = this.googleCalendarService;
    if (calendar) this.background(() => calendar.pushTask(userId, task));
  }

  private syncShared(taskId: string, updates: Partial<Task>): void {
    const sharing = this.taskSharingService;
    if (sharing) this.background(() => sharing.syncSharedFields(taskId, updates));
  }

  async update(id: string, userId: string, input: UpdateTaskInput): Promise<Task> {
    const task = await this.taskRepo.findById(id, userId);
    if (!task) throw notFound("task");

    if (input.listId != null && input.listId !== task.listId) {
      await this.assertListOwned(input.listId, userId);
    }
    if (input.locationId != null && input.locationId !== task.locationId) {
      await this.assertLocationOwned(input.locationId, userId);
    }
    if (
      input.shareCompletionListId != null &&
      input.shareCompletionListId !== task.shareCompletionListId
    ) {
      await this.assertListOwned(input.shareCompletionListId, userId);
    }
    if (input.blockedByTaskId != null && input.blockedByTaskId !== task.blockedByTaskId) {
      await this.assertCanDependOn(id, userId, input.blockedByTaskId);
    }

    const today = await this.todayForRecurrence(userId, input);
    const updates = this.buildUpdates(task, input, today);

    const updated = await this.taskRepo.update(id, userId, updates);
    if (!updated) throw notFound("task");

    const calendar = this.googleCalendarService;
    if (updated.dueDate) this.pushToCalendar(userId, updated);
    else if (calendar) this.background(() => calendar.deleteTaskEvent(userId, id));
    this.syncShared(id, updates);

    return updated;
  }

  /**
   * `deleteFromCalendar` also removes the task's Google Calendar event (the user is asked
   * in the UI). It must run before the task is deleted — the calendar link is deleted
   * with the task. So must the notification for people the task is shared with: the
   * shares disappear with the task. Nothing happens for a task that isn't the user's.
   */
  async delete(
    id: string,
    userId: string,
    options: { deleteFromCalendar?: boolean } = {},
  ): Promise<boolean> {
    const task = await this.taskRepo.findById(id, userId);
    if (!task) return true;

    if (options.deleteFromCalendar) await this.deleteCalendarEvents(userId, [id]);
    await this.notifyOwnerDeleted([id]);
    await this.attachmentFiles?.deleteFilesForTasks(userId, [id]);
    await this.taskRepo.delete(id, userId);

    return true;
  }

  async toggleCompleted(id: string, userId: string): Promise<Task> {
    const task = await this.taskRepo.findById(id, userId);
    if (!task) throw notFound("task");

    if (!task.isCompleted && task.recurrence) {
      return this.completeRecurring(task, userId, await this.localToday(userId));
    }

    const toggled = await this.taskRepo.update(id, userId, {
      isCompleted: !task.isCompleted,
      completedAt: !task.isCompleted ? new Date() : null,
    });
    if (!toggled) throw notFound("task");

    if (toggled.dueDate) this.pushToCalendar(userId, toggled);
    if (toggled.isCompleted) {
      this.background(() => this.runCompletionHooks(id, userId));
    }

    return toggled;
  }

  /**
   * Completing a recurring task moves it to its next occurrence instead of finishing it.
   * Occurrences already in the past are skipped — completing it late shouldn't leave it
   * overdue again. The next occurrence starts with its steps unchecked, and tasks that
   * waited for this one are released (it never becomes completed itself).
   */
  private async completeRecurring(task: Task, userId: string, today: string): Promise<Task> {
    const baseDueDate = task.dueDate ?? today;
    const nextDueDate = nextOccurrenceFrom(task.recurrence!, baseDueDate, today);
    const updates: Partial<Task> = {
      isCompleted: false,
      completedAt: null,
      ...(nextDueDate
        ? occurrenceUpdates(task, nextDueDate)
        : { dueDate: baseDueDate, reminderAt: computeDefaultReminder(baseDueDate) }),
    };

    const rolled = await this.taskRepo.update(task.id, userId, updates);
    if (!rolled) throw notFound("task");

    await this.resetSteps(task.id);
    await this.releaseDependents(task.id, userId);

    if (rolled.dueDate) this.pushToCalendar(userId, rolled);
    this.syncShared(task.id, updates);

    return rolled;
  }

  private async resetSteps(taskId: string): Promise<void> {
    const stepRepo = this.stepRepo;
    if (!stepRepo) return;
    const steps = await stepRepo.findByTask(taskId);
    await Promise.all(
      steps
        .filter((step) => step.isCompleted)
        .map((step) => stepRepo.update(step.id, { isCompleted: false })),
    );
  }

  private async releaseDependents(taskId: string, userId: string): Promise<void> {
    const dependentIds = await this.taskRepo.findDependentTaskIds(taskId);
    if (dependentIds.length === 0) return;
    await this.taskRepo.updateMany(dependentIds, userId, { blockedByTaskId: null });
  }

  /** What follows a task being completed for people it is shared with. */
  private async runCompletionHooks(taskId: string, userId: string): Promise<void> {
    const sharing = this.taskSharingService;
    if (!sharing) return;
    await Promise.all([
      sharing.notifyOwnerAction(taskId, "completed").catch(logBackgroundFailure),
      sharing.evaluateCompletionRule(taskId, userId).catch(logBackgroundFailure),
    ]);
  }

  /**
   * Moves a recurring task whose occurrence was missed (its day passed unfinished) to the
   * next occurrence — today at the earliest — when the task is set to skip missed
   * occurrences. Returns the moved task, or null when there's nothing to move.
   */
  async skipMissedOccurrence(id: string, userId: string, today: string): Promise<Task | null> {
    const task = await this.taskRepo.findById(id, userId);
    if (!task || task.isCompleted || !task.recurrence || !task.skipMissedRecurrence) return null;
    if (!task.dueDate || task.dueDate.slice(0, 10) >= today) return null;

    const nextDueDate = nextOccurrenceFrom(task.recurrence, task.dueDate, today, {
      includeToday: true,
    });
    if (!nextDueDate) return null;

    const updates = occurrenceUpdates(task, nextDueDate);
    const moved = await this.taskRepo.update(id, userId, updates);
    if (!moved) return null;

    if (moved.dueDate) this.pushToCalendar(userId, moved);
    this.syncShared(id, updates);
    return moved;
  }

  async reorder(userId: string, items: ReorderItem[]): Promise<boolean> {
    await this.taskRepo.updateSortOrders(userId, items);
    return true;
  }

  async getByListId(listId: string, userId: string): Promise<Task[]> {
    return this.taskRepo.findByListId(listId, userId);
  }

  async importTasks(userId: string, tasks: ImportTaskInput[]): Promise<ImportTasksResult> {
    if (!this.listRepo) throw new Error("ListRepository not configured for import");

    const userLists = await this.listRepo.findByUser(userId);
    const listMap = new Map<string, string>(); // listName → listId
    const createdLists: string[] = [];

    // Find default list
    const defaultList = userLists.find((l) => l.isDefault);
    if (!defaultList) throw new Error("Default list not found");

    // Pre-map existing lists by name (case-insensitive)
    for (const list of userLists) {
      listMap.set(list.name.toLowerCase(), list.id);
    }

    const items = tasks.filter((t) => t.title?.trim());

    // Create the lists that don't exist yet
    const newListNames = [
      ...new Set(items.map((t) => t.listName?.trim()).filter((n): n is string => !!n)),
    ].filter((name) => !listMap.has(name.toLowerCase()));
    if (newListNames.length > 0) {
      let listSort = (await this.listRepo.findMaxSortOrder(userId)) ?? -1;
      for (const name of newListNames) {
        if (listMap.has(name.toLowerCase())) continue; // differs only by case from one just made
        const newList = await this.listRepo.create({ userId, name, sortOrder: ++listSort });
        listMap.set(name.toLowerCase(), newList.id);
        createdLists.push(name);
      }
    }

    // New tasks go above the existing ones — one lookup per list, then counted down locally
    const nextSortByList = new Map<string, number>();
    const values: NewTaskValues[] = [];
    const completedAt = new Date();
    for (const task of items) {
      const listName = task.listName?.trim().toLowerCase();
      const listId = (listName && listMap.get(listName)) || defaultList.id;

      let sortOrder = nextSortByList.get(listId);
      if (sortOrder === undefined) {
        sortOrder = ((await this.taskRepo.findMinSortOrder(listId)) ?? 1) - 1;
      }
      nextSortByList.set(listId, sortOrder - 1);

      const dueDate = task.dueDate ?? null;
      values.push({
        userId,
        listId,
        title: task.title.trim(),
        notes: task.notes ?? null,
        dueDate,
        dueDateEnd: null,
        reminderAt: computeDefaultReminder(dueDate),
        sortOrder,
        ...(task.isCompleted ? { isCompleted: true, completedAt } : {}),
      });
    }

    // One repository call — the tasks land whole or not at all
    await this.taskRepo.createMany(values);

    return { importedCount: values.length, createdLists };
  }

  async setDependency(
    taskId: string,
    userId: string,
    blockedByTaskId: string | null,
  ): Promise<Task> {
    return this.update(taskId, userId, { blockedByTaskId });
  }

  async deleteMany(
    ids: string[],
    userId: string,
    options: { deleteFromCalendar?: boolean } = {},
  ): Promise<boolean> {
    const ownedIds = (await this.taskRepo.findByIds([...new Set(ids)], userId)).map((t) => t.id);
    if (ownedIds.length === 0) return true;

    if (options.deleteFromCalendar) await this.deleteCalendarEvents(userId, ownedIds);
    await this.notifyOwnerDeleted(ownedIds);
    await this.attachmentFiles?.deleteFilesForTasks(userId, ownedIds);
    await this.taskRepo.deleteMany(ownedIds, userId);
    return true;
  }

  /** Best effort — a Google failure must not prevent deleting the task. */
  private async deleteCalendarEvents(userId: string, ids: string[]): Promise<void> {
    if (!this.googleCalendarService) return;
    for (const id of ids) {
      await this.googleCalendarService
        .deleteTaskEvent(userId, id)
        .catch((err) => console.error("[TaskService] calendar event deletion failed:", err));
    }
  }

  /**
   * Tells people the tasks are shared with that the owner deleted them. Has to finish
   * before the delete (the shares are deleted with the task); best effort — a failed
   * notification must not prevent deleting the task.
   */
  private async notifyOwnerDeleted(ids: string[]): Promise<void> {
    if (!this.taskSharingService) return;
    for (const id of ids) {
      await this.taskSharingService.notifyOwnerAction(id, "deleted").catch(logBackgroundFailure);
    }
  }

  /**
   * Same rules as `update`, applied to each task: tasks that end up with the same change
   * are written together, so the usual bulk edit is still one UPDATE.
   */
  async updateMany(ids: string[], userId: string, input: BulkTaskUpdateInput): Promise<boolean> {
    const tasks = await this.taskRepo.findByIds([...new Set(ids)], userId);
    if (tasks.length === 0) return true;

    if (input.listId != null) await this.assertListOwned(input.listId, userId);

    const today = await this.todayForRecurrence(userId, input);
    const groups = new Map<string, { updates: Partial<Task>; tasks: Task[] }>();
    for (const task of tasks) {
      const updates = this.buildUpdates(task, input, today);
      const key = JSON.stringify(updates);
      const group = groups.get(key) ?? { updates, tasks: [] };
      group.tasks.push(task);
      groups.set(key, group);
    }

    const changed: { before: Task; after: Task; updates: Partial<Task> }[] = [];
    for (const { updates, tasks: groupTasks } of groups.values()) {
      if (Object.keys(updates).length === 0) continue;
      await this.taskRepo.updateMany(
        groupTasks.map((t) => t.id),
        userId,
        updates,
      );
      for (const task of groupTasks) {
        changed.push({ before: task, after: { ...task, ...updates }, updates });
      }
    }

    // One after another — a large selection mustn't flood the database or Google at once
    const calendar = this.googleCalendarService;
    const sharing = this.taskSharingService;
    this.background(async () => {
      for (const { before, after, updates } of changed) {
        if (calendar && after.dueDate) {
          await calendar.pushTask(userId, after).catch(logBackgroundFailure);
        } else if (calendar && before.dueDate) {
          await calendar.deleteTaskEvent(userId, after.id).catch(logBackgroundFailure);
        }
        if (sharing) {
          await sharing.syncSharedFields(after.id, updates).catch(logBackgroundFailure);
        }
      }
    });

    return true;
  }

  /**
   * Same rules as `toggleCompleted`: a recurring task moves to its next occurrence, the
   * others are completed together in one UPDATE and then get the calendar and sharing
   * follow-ups. Tasks already in the wanted state are left alone.
   */
  async setManyCompleted(ids: string[], userId: string, isCompleted: boolean): Promise<boolean> {
    const tasks = (await this.taskRepo.findByIds([...new Set(ids)], userId)).filter(
      (t) => t.isCompleted !== isCompleted,
    );
    if (tasks.length === 0) return true;

    const recurring = isCompleted ? tasks.filter((t) => t.recurrence) : [];
    const plain = isCompleted ? tasks.filter((t) => !t.recurrence) : tasks;

    if (plain.length > 0) {
      const change = { isCompleted, completedAt: isCompleted ? new Date() : null };
      await this.taskRepo.updateMany(
        plain.map((t) => t.id),
        userId,
        change,
      );

      const calendar = this.googleCalendarService;
      this.background(async () => {
        for (const task of plain) {
          if (calendar && task.dueDate) {
            await calendar.pushTask(userId, { ...task, ...change }).catch(logBackgroundFailure);
          }
          if (isCompleted) await this.runCompletionHooks(task.id, userId);
        }
      });
    }

    if (recurring.length > 0) {
      const today = await this.localToday(userId);
      for (const task of recurring) {
        await this.completeRecurring(task, userId, today);
      }
    }

    return true;
  }

  async searchTasks(userId: string, query: string, tagIds?: string[]): Promise<Task[]> {
    return this.taskRepo.searchTasks(userId, query, tagIds);
  }

  async convertToList(taskId: string, userId: string): Promise<List> {
    if (!this.listRepo) throw new Error("ListRepository not configured");
    if (!this.stepRepo) throw new Error("StepRepository not configured");

    const task = await this.taskRepo.findById(taskId, userId);
    if (!task) throw notFound("task");

    const steps = await this.stepRepo.findByTask(taskId);

    const maxSort = await this.listRepo.findMaxSortOrder(userId);
    const newList = await this.listRepo.create({
      userId,
      name: task.title,
      sortOrder: (maxSort ?? -1) + 1,
    });

    await this.attachmentFiles?.deleteFilesForTasks(userId, [taskId]);
    // The steps become tasks and the original task goes away in one transaction
    await this.taskRepo.replaceWithTasks(
      taskId,
      userId,
      steps.map((step, i) => ({
        userId,
        listId: newList.id,
        title: step.title,
        notes: null,
        dueDate: null,
        dueDateEnd: null,
        reminderAt: null,
        sortOrder: i,
      })),
    );

    return newList;
  }

  async clone(id: string, userId: string): Promise<Task> {
    const task = await this.taskRepo.findById(id, userId);
    if (!task) throw notFound("task");
    if (!this.stepRepo) throw new Error("StepRepository not configured");

    const minSort = await this.taskRepo.findMinSortOrder(task.listId);
    const sortOrder = (minSort ?? 1) - 1;

    const steps = await this.stepRepo.findByTask(id);
    const tags = this.tagRepo ? await this.tagRepo.findByTask(id) : [];

    // The copy, its steps and its tags are written in one transaction
    return this.taskRepo.createWithStepsAndTags(
      {
        userId,
        listId: task.listId,
        title: task.title,
        notes: task.notes,
        dueDate: null,
        dueDateEnd: null,
        reminderAt: null,
        recurrence: null,
        locationId: task.locationId,
        locationRadius: task.locationRadius,
        deviceContext: task.deviceContext,
        sortOrder,
      },
      steps.map((step) => ({ title: step.title, sortOrder: step.sortOrder })),
      tags.map((tag) => tag.id),
    );
  }
}
