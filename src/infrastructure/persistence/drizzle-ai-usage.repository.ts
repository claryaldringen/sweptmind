import { eq, and, gt, lt, sql } from "drizzle-orm";
import type { Database } from "@/server/db";
import * as schema from "@/server/db/schema";
import type { AiUsage } from "@/domain/entities/ai-usage";
import type { IAiUsageRepository } from "@/domain/repositories/ai-usage.repository";

export class DrizzleAiUsageRepository implements IAiUsageRepository {
  constructor(private readonly db: Database) {}

  async getByUserAndMonth(userId: string, yearMonth: string): Promise<AiUsage | undefined> {
    return this.db.query.aiUsage.findFirst({
      where: and(eq(schema.aiUsage.userId, userId), eq(schema.aiUsage.yearMonth, yearMonth)),
    });
  }

  async reserve(userId: string, yearMonth: string, limit: number): Promise<boolean> {
    if (limit <= 0) return false;
    // One statement: the first analysis of the month inserts the row, later ones increment
    // it only while it is below the limit. The row lock makes concurrent requests queue,
    // so the count can never pass the limit; no row returned = nothing reserved.
    const rows = await this.db
      .insert(schema.aiUsage)
      .values({ userId, yearMonth, analysisCount: 1 })
      .onConflictDoUpdate({
        target: [schema.aiUsage.userId, schema.aiUsage.yearMonth],
        set: {
          analysisCount: sql`${schema.aiUsage.analysisCount} + 1`,
          updatedAt: new Date(),
        },
        setWhere: lt(schema.aiUsage.analysisCount, limit),
      })
      .returning({ id: schema.aiUsage.id });
    return rows.length > 0;
  }

  async release(userId: string, yearMonth: string): Promise<void> {
    await this.db
      .update(schema.aiUsage)
      .set({ analysisCount: sql`${schema.aiUsage.analysisCount} - 1`, updatedAt: new Date() })
      .where(
        and(
          eq(schema.aiUsage.userId, userId),
          eq(schema.aiUsage.yearMonth, yearMonth),
          gt(schema.aiUsage.analysisCount, 0),
        ),
      );
  }
}
