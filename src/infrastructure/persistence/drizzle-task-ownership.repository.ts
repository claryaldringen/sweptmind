import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "@/server/db";
import * as schema from "@/server/db/schema";
import type { ITaskOwnershipRepository } from "@/domain/repositories/task-ownership.repository";

export class DrizzleTaskOwnershipRepository implements ITaskOwnershipRepository {
  constructor(private readonly db: Database) {}

  async findOwnedIds(taskIds: string[], userId: string): Promise<Set<string>> {
    if (taskIds.length === 0 || !userId) return new Set();
    const rows = await this.db
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(and(inArray(schema.tasks.id, taskIds), eq(schema.tasks.userId, userId)));
    return new Set(rows.map((row) => row.id));
  }
}
