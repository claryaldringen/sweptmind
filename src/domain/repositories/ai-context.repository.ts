export interface AiContextTask {
  id: string;
  title: string;
  listId: string;
}

export interface AiContextCompletedTask {
  title: string;
  listId: string;
  completedAt: Date | null;
  hadSteps: boolean;
}

/**
 * Narrow, bounded reads for the LLM prompt — only the columns the prompt uses, never a
 * user's whole task table.
 */
export interface IAiContextRepository {
  /** The user's open tasks, newest first. */
  findActiveTasks(userId: string, limit: number): Promise<AiContextTask[]>;
  /** The user's most recently completed tasks. */
  findRecentCompleted(userId: string, limit: number): Promise<AiContextCompletedTask[]>;
  /** Those of the given tasks that belong to the user. */
  findOwnedTasks(taskIds: string[], userId: string): Promise<AiContextTask[]>;
}
