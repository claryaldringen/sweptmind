import type { SharedTask } from "../entities/shared-task";

export interface ISharedTaskRepository {
  /**
   * Returns null when the task is already shared with that connection (unique
   * source task + connection) – nothing is inserted in that case.
   */
  create(
    connectionId: string,
    sourceTaskId: string,
    targetTaskId: string,
  ): Promise<SharedTask | null>;
  findById(id: string): Promise<SharedTask | undefined>;
  findBySourceTask(taskId: string): Promise<SharedTask[]>;
  findBySourceTaskAndConnection(
    taskId: string,
    connectionId: string,
  ): Promise<SharedTask | undefined>;
  findByTargetTask(taskId: string): Promise<SharedTask | undefined>;
  findByConnection(connectionId: string): Promise<SharedTask[]>;
  deleteByConnection(connectionId: string): Promise<void>;
  delete(id: string): Promise<void>;
  findBySourceTaskIds(taskIds: string[]): Promise<Map<string, SharedTask[]>>;
  findByTargetTaskIds(taskIds: string[]): Promise<Map<string, SharedTask | undefined>>;
}
