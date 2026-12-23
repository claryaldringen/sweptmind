import { eq, and, or, asc, gte, like, inArray, isNotNull, notExists, sql } from "drizzle-orm";
import type { Database } from "@/server/db";
import * as schema from "@/server/db/schema";
import type { CalendarSync } from "@/domain/entities/calendar-sync";
import type { Task } from "@/domain/entities/task";
import type {
  CalendarSyncScope,
  CalendarTask,
  ICalendarSyncRepository,
} from "@/domain/repositories/calendar-sync.repository";

/** Rows a calendar client created (no Google event) first, then by UID — always the same pick. */
function byClientRowFirst(a: CalendarSync, b: CalendarSync): number {
  const aGoogle = a.googleCalendarEventId ? 1 : 0;
  const bGoogle = b.googleCalendarEventId ? 1 : 0;
  if (aGoogle !== bGoogle) return aGoogle - bGoogle;
  return a.icalUid < b.icalUid ? -1 : a.icalUid > b.icalUid ? 1 : 0;
}

export class DrizzleCalendarSyncRepository implements ICalendarSyncRepository {
  constructor(private readonly db: Database) {}

  async findByUserId(userId: string): Promise<CalendarSync[]> {
    return this.db.query.calendarSync.findMany({
      where: eq(schema.calendarSync.userId, userId),
    });
  }

  async findByTaskId(taskId: string): Promise<CalendarSync | undefined> {
    const rows = await this.db.query.calendarSync.findMany({
      where: eq(schema.calendarSync.taskId, taskId),
    });
    return rows.sort(byClientRowFirst)[0];
  }

  async findGoogleEntryByTaskId(taskId: string): Promise<CalendarSync | undefined> {
    return this.db.query.calendarSync.findFirst({
      where: and(
        eq(schema.calendarSync.taskId, taskId),
        isNotNull(schema.calendarSync.googleCalendarEventId),
      ),
      orderBy: asc(schema.calendarSync.icalUid),
    });
  }

  async findByIcalUid(userId: string, icalUid: string): Promise<CalendarSync | undefined> {
    return this.db.query.calendarSync.findFirst({
      where: and(eq(schema.calendarSync.userId, userId), eq(schema.calendarSync.icalUid, icalUid)),
    });
  }

  async upsert(data: {
    userId: string;
    taskId: string;
    icalUid: string;
    etag: string;
  }): Promise<CalendarSync> {
    const [row] = await this.db
      .insert(schema.calendarSync)
      .values(data)
      .onConflictDoUpdate({
        target: [schema.calendarSync.userId, schema.calendarSync.icalUid],
        set: { taskId: data.taskId, etag: data.etag, lastSyncedAt: new Date() },
      })
      .returning();
    return row;
  }

  async updateEtag(id: string, etag: string): Promise<void> {
    await this.db
      .update(schema.calendarSync)
      .set({ etag, lastSyncedAt: new Date() })
      .where(eq(schema.calendarSync.id, id));
  }

  async deleteByTaskId(taskId: string): Promise<void> {
    await this.db.delete(schema.calendarSync).where(eq(schema.calendarSync.taskId, taskId));
  }

  async deleteByIcalUid(userId: string, icalUid: string): Promise<void> {
    await this.db
      .delete(schema.calendarSync)
      .where(and(eq(schema.calendarSync.userId, userId), eq(schema.calendarSync.icalUid, icalUid)));
  }

  async findByGoogleEventId(userId: string, eventId: string): Promise<CalendarSync | undefined> {
    return this.db.query.calendarSync.findFirst({
      where: and(
        eq(schema.calendarSync.userId, userId),
        eq(schema.calendarSync.googleCalendarEventId, eventId),
      ),
      orderBy: asc(schema.calendarSync.icalUid),
    });
  }

  async updateGoogleEventId(id: string, googleEventId: string | null): Promise<void> {
    await this.db
      .update(schema.calendarSync)
      .set({ googleCalendarEventId: googleEventId })
      .where(eq(schema.calendarSync.id, id));
  }

  async findByTaskIds(taskIds: string[]): Promise<Map<string, CalendarSync>> {
    if (taskIds.length === 0) return new Map();
    const rows = await this.db.query.calendarSync.findMany({
      where: inArray(schema.calendarSync.taskId, taskIds),
    });
    const map = new Map<string, CalendarSync>();
    // Reverse order, so the row with a Google event is the one that stays
    for (const row of rows.sort(byClientRowFirst)) map.set(row.taskId, row);
    return map;
  }

  async findCalendarTasks(userId: string, completedSince: Date): Promise<CalendarTask[]> {
    const rows = await this.db
      .select({ task: schema.tasks, sync: schema.calendarSync })
      .from(schema.tasks)
      .leftJoin(schema.calendarSync, eq(schema.calendarSync.taskId, schema.tasks.id))
      .where(
        and(
          eq(schema.tasks.userId, userId),
          isNotNull(schema.tasks.dueDate),
          or(
            eq(schema.tasks.isCompleted, false),
            gte(
              sql`coalesce(${schema.tasks.completedAt}, ${schema.tasks.updatedAt})`,
              completedSince,
            ),
          ),
        ),
      )
      .orderBy(asc(schema.tasks.dueDate), asc(schema.tasks.id));

    const byTask = new Map<string, { task: Task; syncs: CalendarSync[] }>();
    for (const row of rows) {
      const entry = byTask.get(row.task.id) ?? { task: row.task, syncs: [] };
      if (row.sync) entry.syncs.push(row.sync);
      byTask.set(row.task.id, entry);
    }
    return [...byTask.values()].map(({ task, syncs }) => ({
      task,
      icalUid: syncs.sort(byClientRowFirst)[0]?.icalUid ?? null,
    }));
  }

  async findTasksWithoutGoogleEvent(
    userId: string,
    scope: CalendarSyncScope,
    limit: number,
  ): Promise<Task[]> {
    const inScope = scope.syncAll
      ? undefined
      : or(
          eq(schema.tasks.forceCalendarSync, true),
          like(schema.tasks.dueDate, "%T%"),
          scope.syncDateRange ? isNotNull(schema.tasks.dueDateEnd) : undefined,
        );

    return this.db
      .select()
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.userId, userId),
          eq(schema.tasks.isCompleted, false),
          isNotNull(schema.tasks.dueDate),
          inScope,
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(schema.calendarSync)
              .where(
                and(
                  eq(schema.calendarSync.taskId, schema.tasks.id),
                  isNotNull(schema.calendarSync.googleCalendarEventId),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(schema.tasks.dueDate))
      .limit(limit);
  }
}
