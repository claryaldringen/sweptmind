import { eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/server/db";
import * as schema from "@/server/db/schema";
import type { ITaskAiAnalysisRepository } from "@/domain/repositories/task-ai-analysis.repository";
import type {
  TaskAiAnalysis,
  CreateAiAnalysisInput,
  DecompositionStep,
  CallIntent,
  ShoppingItem,
} from "@/domain/entities/task-ai-analysis";

function toEntity(row: typeof schema.taskAiAnalyses.$inferSelect): TaskAiAnalysis {
  return {
    ...row,
    decomposition: (row.decomposition as DecompositionStep[] | null) ?? null,
    callIntent: (row.callIntent as CallIntent | null) ?? null,
    shoppingDistribution: (row.shoppingDistribution as ShoppingItem[] | null) ?? null,
  };
}

export class DrizzleTaskAiAnalysisRepository implements ITaskAiAnalysisRepository {
  constructor(private readonly db: Database) {}

  async findByTaskId(taskId: string): Promise<TaskAiAnalysis | undefined> {
    const row = await this.db.query.taskAiAnalyses.findFirst({
      where: eq(schema.taskAiAnalyses.taskId, taskId),
    });
    return row ? toEntity(row) : undefined;
  }

  async findByTaskIds(taskIds: string[]): Promise<Map<string, TaskAiAnalysis>> {
    if (taskIds.length === 0) return new Map();
    const rows = await this.db.query.taskAiAnalyses.findMany({
      where: inArray(schema.taskAiAnalyses.taskId, taskIds),
    });
    const map = new Map<string, TaskAiAnalysis>();
    for (const row of rows) {
      map.set(row.taskId, toEntity(row));
    }
    return map;
  }

  async upsert(input: CreateAiAnalysisInput): Promise<TaskAiAnalysis> {
    const [result] = await this.db
      .insert(schema.taskAiAnalyses)
      .values(input)
      .onConflictDoUpdate({
        target: schema.taskAiAnalyses.taskId,
        set: {
          isActionable: input.isActionable,
          suggestion: input.suggestion,
          suggestedTitle: input.suggestedTitle,
          projectName: input.projectName,
          decomposition: input.decomposition,
          duplicateTaskId: input.duplicateTaskId,
          callIntent: input.callIntent,
          shoppingDistribution: input.shoppingDistribution,
          analyzedTitle: input.analyzedTitle,
          createdAt: new Date(),
        },
      })
      .returning();
    return toEntity(result);
  }

  async upsertMany(inputs: CreateAiAnalysisInput[]): Promise<void> {
    if (inputs.length === 0) return;
    const t = schema.taskAiAnalyses;
    await this.db
      .insert(t)
      .values(inputs)
      .onConflictDoUpdate({
        target: t.taskId,
        set: {
          isActionable: sql`excluded.${sql.identifier(t.isActionable.name)}`,
          suggestion: sql`excluded.${sql.identifier(t.suggestion.name)}`,
          suggestedTitle: sql`excluded.${sql.identifier(t.suggestedTitle.name)}`,
          projectName: sql`excluded.${sql.identifier(t.projectName.name)}`,
          decomposition: sql`excluded.${sql.identifier(t.decomposition.name)}`,
          duplicateTaskId: sql`excluded.${sql.identifier(t.duplicateTaskId.name)}`,
          callIntent: sql`excluded.${sql.identifier(t.callIntent.name)}`,
          shoppingDistribution: sql`excluded.${sql.identifier(t.shoppingDistribution.name)}`,
          analyzedTitle: sql`excluded.${sql.identifier(t.analyzedTitle.name)}`,
          createdAt: new Date(),
        },
      });
  }

  async deleteByTaskId(taskId: string): Promise<void> {
    await this.db.delete(schema.taskAiAnalyses).where(eq(schema.taskAiAnalyses.taskId, taskId));
  }
}
