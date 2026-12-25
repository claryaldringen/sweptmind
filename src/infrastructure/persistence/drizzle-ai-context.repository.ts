import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/server/db";
import * as schema from "@/server/db/schema";
import type {
  AiContextCompletedTask,
  AiContextTask,
  IAiContextRepository,
} from "@/domain/repositories/ai-context.repository";

export class DrizzleAiContextRepository implements IAiContextRepository {
  constructor(private readonly db: Database) {}

  async findActiveTasks(userId: string, limit: number): Promise<AiContextTask[]> {
    return this.db
      .select({ id: schema.tasks.id, title: schema.tasks.title, listId: schema.tasks.listId })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.userId, userId), eq(schema.tasks.isCompleted, false)))
      .orderBy(desc(schema.tasks.createdAt))
      .limit(limit);
  }

  async findRecentCompleted(userId: string, limit: number): Promise<AiContextCompletedTask[]> {
    return this.db
      .select({
        title: schema.tasks.title,
        listId: schema.tasks.listId,
        completedAt: schema.tasks.completedAt,
        // Columns spelled out with their table: in a single-table select Drizzle renders
        // bare column names, and a bare "id" inside the subquery would mean steps.id
        hadSteps: sql<boolean>`exists (select 1 from ${schema.steps} where ${schema.steps}.${sql.identifier(schema.steps.taskId.name)} = ${schema.tasks}.${sql.identifier(schema.tasks.id.name)})`,
      })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.userId, userId), eq(schema.tasks.isCompleted, true)))
      .orderBy(desc(schema.tasks.completedAt))
      .limit(limit);
  }

  async findOwnedTasks(taskIds: string[], userId: string): Promise<AiContextTask[]> {
    if (taskIds.length === 0) return [];
    return this.db
      .select({ id: schema.tasks.id, title: schema.tasks.title, listId: schema.tasks.listId })
      .from(schema.tasks)
      .where(and(inArray(schema.tasks.id, taskIds), eq(schema.tasks.userId, userId)));
  }
}
