import type { Step } from "../entities/task";

export interface IStepRepository {
  findById(id: string): Promise<Step | undefined>;
  findByTask(taskId: string): Promise<Step[]>;
  findByTaskIds(taskIds: string[]): Promise<Map<string, Step[]>>;
  findMaxSortOrder(taskId: string): Promise<number | undefined>;
  create(values: { id?: string; taskId: string; title: string; sortOrder: number }): Promise<Step>;
  update(id: string, data: Partial<Step>): Promise<Step>;
  delete(id: string): Promise<void>;
  /** Deletes the given steps in one statement – only those on tasks owned by the user. */
  deleteMany(ids: string[], userId: string): Promise<void>;
  /** Sets the sort order of steps of one task in one statement; steps of other tasks are ignored. */
  reorder(taskId: string, items: { id: string; sortOrder: number }[]): Promise<void>;
}
