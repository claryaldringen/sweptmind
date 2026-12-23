import type { TaskAiAnalysis, CreateAiAnalysisInput } from "../entities/task-ai-analysis";

export interface ITaskAiAnalysisRepository {
  findByTaskId(taskId: string): Promise<TaskAiAnalysis | undefined>;
  findByTaskIds(taskIds: string[]): Promise<Map<string, TaskAiAnalysis>>;
  upsert(input: CreateAiAnalysisInput): Promise<TaskAiAnalysis>;
  /** Same as upsert for several tasks, in one statement. */
  upsertMany(inputs: CreateAiAnalysisInput[]): Promise<void>;
  deleteByTaskId(taskId: string): Promise<void>;
}
