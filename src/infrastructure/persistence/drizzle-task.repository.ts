import { eq, and, or, not, isNotNull, asc, desc, inArray, count, ilike, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "@/server/db";
import * as schema from "@/server/db/schema";
import type { Task, ReorderItem } from "@/domain/entities/task";
import type {
  ITaskRepository,
  ITaskBatchRepository,
  NewTaskValues,
  PaginationOpts,
} from "@/domain/repositories/task.repository";
import { isFutureTask } from "@/domain/services/task-visibility";

/**
 * A changed due date (rescheduling, next recurrence) must be announced again. Calendar syncs
 * often rewrite the same value, so compare in SQL — SET expressions see the old row.
 */
function withNotificationReset(data: Partial<Task>) {
  if (!("dueDate" in data)) return data;
  return {
    ...data,
    notifiedAt: sql`CASE WHEN ${schema.tasks.dueDate} IS DISTINCT FROM ${data.dueDate ?? null} THEN NULL ELSE ${schema.tasks.notifiedAt} END`,
  };
}

const INSERT_CHUNK_SIZE = 500;

/** Escapes LIKE wildcards so that user input only ever matches literally. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * One UPDATE for any number of rows: the new sort orders come in as a VALUES list joined
 * to the table, and the user filter keeps other users' rows out of reach.
 */
export function buildSortOrderUpdate(userId: string, items: ReorderItem[]) {
  const rows = sql.join(
    items.map((item) => sql`(${item.id}::text, ${item.sortOrder}::integer)`),
    sql`, `,
  );
  return sql`UPDATE ${schema.tasks} SET "sort_order" = v.sort_order FROM (VALUES ${rows}) AS v(id, sort_order) WHERE ${schema.tasks.id} = v.id AND ${schema.tasks.userId} = ${userId}`;
}

export class DrizzleTaskRepository implements ITaskRepository, ITaskBatchRepository {
  constructor(private readonly db: Database) {}

  async findById(id: string, userId: string): Promise<Task | undefined> {
    return this.db.query.tasks.findFirst({
      where: and(eq(schema.tasks.id, id), eq(schema.tasks.userId, userId)),
    });
  }

  /**
   * Batch variant of findById for the GraphQL `taskById` dataloader. Not on
   * ITaskRepository: no domain service needs it.
   */
  async findByIds(ids: string[], userId: string): Promise<Task[]> {
    if (ids.length === 0) return [];
    return this.db.query.tasks.findMany({
      where: and(inArray(schema.tasks.id, ids), eq(schema.tasks.userId, userId)),
    });
  }

  async findByList(listId: string, userId: string, opts?: PaginationOpts): Promise<Task[]> {
    return this.db.query.tasks.findMany({
      where: and(eq(schema.tasks.listId, listId), eq(schema.tasks.userId, userId)),
      orderBy: asc(schema.tasks.sortOrder),
      ...(opts?.limit != null && { limit: opts.limit }),
      ...(opts?.offset != null && { offset: opts.offset }),
    });
  }

  async findPlanned(userId: string, opts?: PaginationOpts): Promise<Task[]> {
    return this.db.query.tasks.findMany({
      where: and(isNotNull(schema.tasks.dueDate), eq(schema.tasks.userId, userId)),
      orderBy: asc(schema.tasks.dueDate),
      ...(opts?.limit != null && { limit: opts.limit }),
      ...(opts?.offset != null && { offset: opts.offset }),
    });
  }

  async findMaxSortOrder(listId: string): Promise<number | undefined> {
    const row = await this.db.query.tasks.findFirst({
      where: eq(schema.tasks.listId, listId),
      orderBy: desc(schema.tasks.sortOrder),
    });
    return row?.sortOrder;
  }

  async findMinSortOrder(listId: string): Promise<number | undefined> {
    const row = await this.db.query.tasks.findFirst({
      where: eq(schema.tasks.listId, listId),
      orderBy: asc(schema.tasks.sortOrder),
    });
    return row?.sortOrder;
  }

  async create(
    values: Partial<Task> & { userId: string; listId: string; title: string; sortOrder: number },
  ): Promise<Task> {
    const [task] = await this.db.insert(schema.tasks).values(values).returning();
    return task;
  }

  async update(id: string, userId: string, data: Partial<Task>): Promise<Task> {
    const [task] = await this.db
      .update(schema.tasks)
      .set(withNotificationReset(data))
      .where(and(eq(schema.tasks.id, id), eq(schema.tasks.userId, userId)))
      .returning();
    return task;
  }

  async delete(id: string, userId: string): Promise<void> {
    await this.db
      .delete(schema.tasks)
      .where(and(eq(schema.tasks.id, id), eq(schema.tasks.userId, userId)));
  }

  async updateSortOrder(id: string, userId: string, sortOrder: number): Promise<void> {
    await this.db
      .update(schema.tasks)
      .set({ sortOrder })
      .where(and(eq(schema.tasks.id, id), eq(schema.tasks.userId, userId)));
  }

  async countActiveByList(listId: string, userId?: string): Promise<number> {
    const [row] = await this.db
      .select({ count: count() })
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.listId, listId),
          eq(schema.tasks.isCompleted, false),
          userId !== undefined ? eq(schema.tasks.userId, userId) : undefined,
        ),
      );
    return row?.count ?? 0;
  }

  async countVisibleByList(listId: string, today: string): Promise<number> {
    const counts = await this.countVisibleByListIds([listId], today);
    return counts.get(listId) ?? 0;
  }

  async countActiveByListIds(listIds: string[], userId?: string): Promise<Map<string, number>> {
    if (listIds.length === 0) return new Map();
    const rows = await this.db
      .select({ listId: schema.tasks.listId, count: count() })
      .from(schema.tasks)
      .where(
        and(
          inArray(schema.tasks.listId, listIds),
          eq(schema.tasks.isCompleted, false),
          userId !== undefined ? eq(schema.tasks.userId, userId) : undefined,
        ),
      )
      .groupBy(schema.tasks.listId);
    const map = new Map<string, number>();
    for (const id of listIds) map.set(id, 0);
    for (const row of rows) map.set(row.listId, row.count);
    return map;
  }

  /**
   * Active tasks that are not "future" on `today` (the user's local date) — the same
   * [isFutureTask] the client uses, so both counts agree. Tasks with no date, reminder,
   * recurrence or blocker are always visible and are counted in SQL; only the rest is
   * loaded (with the blocker's state) and decided by the domain rule.
   */
  async countVisibleByListIds(listIds: string[], today: string): Promise<Map<string, number>> {
    if (listIds.length === 0) return new Map();
    const active = and(inArray(schema.tasks.listId, listIds), eq(schema.tasks.isCompleted, false));
    const conditional = or(
      isNotNull(schema.tasks.dueDate),
      isNotNull(schema.tasks.reminderAt),
      isNotNull(schema.tasks.recurrence),
      isNotNull(schema.tasks.blockedByTaskId),
    );
    const blocker = alias(schema.tasks, "blocker");

    const [alwaysVisible, candidates] = await Promise.all([
      this.db
        .select({ listId: schema.tasks.listId, count: count() })
        .from(schema.tasks)
        .where(and(active, not(conditional!)))
        .groupBy(schema.tasks.listId),
      this.db
        .select({
          listId: schema.tasks.listId,
          dueDate: schema.tasks.dueDate,
          reminderAt: schema.tasks.reminderAt,
          recurrence: schema.tasks.recurrence,
          blockedByTaskId: schema.tasks.blockedByTaskId,
          blockedByTaskIsCompleted: blocker.isCompleted,
        })
        .from(schema.tasks)
        .leftJoin(
          blocker,
          and(
            eq(blocker.id, schema.tasks.blockedByTaskId),
            eq(blocker.userId, schema.tasks.userId),
          ),
        )
        .where(and(active, conditional)),
    ]);

    const map = new Map<string, number>();
    for (const id of listIds) map.set(id, 0);
    for (const row of alwaysVisible) map.set(row.listId, row.count);
    for (const t of candidates) {
      if (!isFutureTask({ ...t, isCompleted: false }, today)) {
        map.set(t.listId, (map.get(t.listId) ?? 0) + 1);
      }
    }
    return map;
  }

  async findByListId(listId: string, userId: string): Promise<Task[]> {
    return this.db.query.tasks.findMany({
      where: and(eq(schema.tasks.listId, listId), eq(schema.tasks.userId, userId)),
      orderBy: asc(schema.tasks.sortOrder),
    });
  }

  async findWithLocation(userId: string, opts?: PaginationOpts): Promise<Task[]> {
    // Find list IDs that have a location
    const locatedLists = await this.db.query.lists.findMany({
      where: and(eq(schema.lists.userId, userId), isNotNull(schema.lists.locationId)),
      columns: { id: true },
    });
    const locatedListIds = locatedLists.map((l) => l.id);

    // Find task IDs from tags that have a location
    const locatedTags = await this.db.query.tags.findMany({
      where: and(eq(schema.tags.userId, userId), isNotNull(schema.tags.locationId)),
      columns: { id: true },
    });
    let locatedTagTaskIds: string[] = [];
    if (locatedTags.length > 0) {
      const tagTaskRows = await this.db.query.taskTags.findMany({
        where: inArray(
          schema.taskTags.tagId,
          locatedTags.map((t) => t.id),
        ),
        columns: { taskId: true },
      });
      locatedTagTaskIds = tagTaskRows.map((r) => r.taskId);
    }

    const orConditions = [isNotNull(schema.tasks.locationId)];
    if (locatedListIds.length > 0) {
      orConditions.push(inArray(schema.tasks.listId, locatedListIds));
    }
    if (locatedTagTaskIds.length > 0) {
      orConditions.push(inArray(schema.tasks.id, locatedTagTaskIds));
    }

    return this.db.query.tasks.findMany({
      where: and(
        eq(schema.tasks.userId, userId),
        eq(schema.tasks.isCompleted, false),
        or(...orConditions),
      ),
      orderBy: asc(schema.tasks.sortOrder),
      ...(opts?.limit != null && { limit: opts.limit }),
      ...(opts?.offset != null && { offset: opts.offset }),
    });
  }

  async findByTagId(tagId: string, userId: string): Promise<Task[]> {
    const taskTagRows = await this.db.query.taskTags.findMany({
      where: eq(schema.taskTags.tagId, tagId),
    });
    const taskIds = taskTagRows.map((r) => r.taskId);
    if (taskIds.length === 0) return [];
    return this.db.query.tasks.findMany({
      where: and(inArray(schema.tasks.id, taskIds), eq(schema.tasks.userId, userId)),
      orderBy: asc(schema.tasks.sortOrder),
    });
  }

  async findContextTasks(
    userId: string,
    deviceContext: string | null,
    locationIds: string[],
  ): Promise<Task[]> {
    // 1. Find lists matching device or location context
    const contextListConditions = [];
    if (deviceContext) {
      contextListConditions.push(eq(schema.lists.deviceContext, deviceContext));
    }
    if (locationIds.length > 0) {
      contextListConditions.push(inArray(schema.lists.locationId, locationIds));
    }

    let contextListIds: string[] = [];
    if (contextListConditions.length > 0) {
      const contextLists = await this.db.query.lists.findMany({
        where: and(eq(schema.lists.userId, userId), or(...contextListConditions)),
        columns: { id: true },
      });
      contextListIds = contextLists.map((l) => l.id);
    }

    // 2. Find tags matching device or location context
    const contextTagConditions = [];
    if (deviceContext) {
      contextTagConditions.push(eq(schema.tags.deviceContext, deviceContext));
    }
    if (locationIds.length > 0) {
      contextTagConditions.push(inArray(schema.tags.locationId, locationIds));
    }

    let contextTagTaskIds: string[] = [];
    if (contextTagConditions.length > 0) {
      const contextTags = await this.db.query.tags.findMany({
        where: and(eq(schema.tags.userId, userId), or(...contextTagConditions)),
        columns: { id: true },
      });
      const contextTagIds = contextTags.map((t) => t.id);
      if (contextTagIds.length > 0) {
        const tagTaskRows = await this.db.query.taskTags.findMany({
          where: inArray(schema.taskTags.tagId, contextTagIds),
          columns: { taskId: true },
        });
        contextTagTaskIds = tagTaskRows.map((r) => r.taskId);
      }
    }

    // 3. Build task conditions: direct match OR list match OR tag match
    const taskConditions = [];
    if (deviceContext) {
      taskConditions.push(eq(schema.tasks.deviceContext, deviceContext));
    }
    if (locationIds.length > 0) {
      taskConditions.push(inArray(schema.tasks.locationId, locationIds));
    }
    if (contextListIds.length > 0) {
      taskConditions.push(inArray(schema.tasks.listId, contextListIds));
    }
    if (contextTagTaskIds.length > 0) {
      taskConditions.push(inArray(schema.tasks.id, contextTagTaskIds));
    }

    if (taskConditions.length === 0) return [];

    return this.db.query.tasks.findMany({
      where: and(
        eq(schema.tasks.userId, userId),
        eq(schema.tasks.isCompleted, false),
        or(...taskConditions),
      ),
      orderBy: asc(schema.tasks.sortOrder),
    });
  }

  async findDependentTaskIds(taskId: string): Promise<string[]> {
    const rows = await this.db.query.tasks.findMany({
      where: eq(schema.tasks.blockedByTaskId, taskId),
      columns: { id: true },
    });
    return rows.map((r) => r.id);
  }

  async countDependentByTaskIds(taskIds: string[]): Promise<Map<string, number>> {
    if (taskIds.length === 0) return new Map();
    const rows = await this.db
      .select({
        blockedByTaskId: schema.tasks.blockedByTaskId,
        count: count(),
      })
      .from(schema.tasks)
      .where(
        and(inArray(schema.tasks.blockedByTaskId, taskIds), eq(schema.tasks.isCompleted, false)),
      )
      .groupBy(schema.tasks.blockedByTaskId);
    const map = new Map<string, number>();
    for (const row of rows) {
      if (row.blockedByTaskId) {
        map.set(row.blockedByTaskId, row.count);
      }
    }
    return map;
  }

  async findByUser(userId: string): Promise<Task[]> {
    return this.db.query.tasks.findMany({
      where: eq(schema.tasks.userId, userId),
      orderBy: asc(schema.tasks.sortOrder),
    });
  }

  async findActiveByUser(userId: string): Promise<Task[]> {
    return this.db.query.tasks.findMany({
      where: and(eq(schema.tasks.userId, userId), eq(schema.tasks.isCompleted, false)),
      orderBy: asc(schema.tasks.sortOrder),
    });
  }

  async findCompletedByUser(userId: string, limit: number, offset: number): Promise<Task[]> {
    return this.db.query.tasks.findMany({
      where: and(eq(schema.tasks.userId, userId), eq(schema.tasks.isCompleted, true)),
      orderBy: desc(schema.tasks.completedAt),
      limit,
      offset,
    });
  }

  async deleteMany(ids: string[], userId: string): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .delete(schema.tasks)
      .where(and(inArray(schema.tasks.id, ids), eq(schema.tasks.userId, userId)));
  }

  async updateMany(ids: string[], userId: string, data: Partial<Task>): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .update(schema.tasks)
      .set(withNotificationReset(data))
      .where(and(inArray(schema.tasks.id, ids), eq(schema.tasks.userId, userId)));
  }

  async findByIds(ids: string[], userId: string): Promise<Task[]> {
    if (ids.length === 0) return [];
    return this.db.query.tasks.findMany({
      where: and(inArray(schema.tasks.id, ids), eq(schema.tasks.userId, userId)),
    });
  }

  async createMany(values: NewTaskValues[]): Promise<void> {
    if (values.length === 0) return;
    // Chunked to stay under the bind parameter limit, in one transaction — all or nothing
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < values.length; i += INSERT_CHUNK_SIZE) {
        await tx.insert(schema.tasks).values(values.slice(i, i + INSERT_CHUNK_SIZE));
      }
    });
  }

  async createWithStepsAndTags(
    values: NewTaskValues,
    steps: { title: string; sortOrder: number }[],
    tagIds: string[],
  ): Promise<Task> {
    return this.db.transaction(async (tx) => {
      const [task] = await tx.insert(schema.tasks).values(values).returning();
      if (steps.length > 0) {
        await tx.insert(schema.steps).values(steps.map((step) => ({ ...step, taskId: task.id })));
      }
      if (tagIds.length > 0) {
        await tx
          .insert(schema.taskTags)
          .values(tagIds.map((tagId) => ({ taskId: task.id, tagId })));
      }
      return task;
    });
  }

  async replaceWithTasks(taskId: string, userId: string, values: NewTaskValues[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      if (values.length > 0) await tx.insert(schema.tasks).values(values);
      await tx
        .delete(schema.tasks)
        .where(and(eq(schema.tasks.id, taskId), eq(schema.tasks.userId, userId)));
    });
  }

  async updateSortOrders(userId: string, items: ReorderItem[]): Promise<void> {
    if (items.length === 0) return;
    await this.db.execute(buildSortOrderUpdate(userId, items));
  }

  async findByIdUnchecked(id: string): Promise<Task | undefined> {
    return this.db.query.tasks.findFirst({
      where: eq(schema.tasks.id, id),
    });
  }

  async updateUnchecked(id: string, data: Partial<Task>): Promise<Task> {
    const [task] = await this.db
      .update(schema.tasks)
      .set({ ...withNotificationReset(data), updatedAt: new Date() })
      .where(eq(schema.tasks.id, id))
      .returning();
    return task;
  }

  async searchTasks(userId: string, query: string, tagIds?: string[]): Promise<Task[]> {
    const results = await this.db.query.tasks.findMany({
      where: and(
        eq(schema.tasks.userId, userId),
        eq(schema.tasks.isCompleted, false),
        ilike(schema.tasks.title, `%${escapeLikePattern(query)}%`),
      ),
      orderBy: asc(schema.tasks.sortOrder),
      limit: 20,
    });

    if (!tagIds || tagIds.length === 0) return results as Task[];

    // Prioritize tasks that share tags
    const tagTaskRows = await this.db.query.taskTags.findMany({
      where: inArray(schema.taskTags.tagId, tagIds),
      columns: { taskId: true },
    });
    const tagTaskIdSet = new Set(tagTaskRows.map((r) => r.taskId));

    return (results as Task[]).sort((a, b) => {
      const aHasTag = tagTaskIdSet.has(a.id) ? 0 : 1;
      const bHasTag = tagTaskIdSet.has(b.id) ? 0 : 1;
      return aHasTag - bHasTag;
    });
  }
}
