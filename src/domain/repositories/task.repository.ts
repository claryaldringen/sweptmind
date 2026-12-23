import type { Task, ReorderItem } from "../entities/task";

export interface PaginationOpts {
  limit?: number;
  offset?: number;
}

export interface ITaskRepository {
  findById(id: string, userId: string): Promise<Task | undefined>;
  findByList(listId: string, userId: string, opts?: PaginationOpts): Promise<Task[]>;

  findPlanned(userId: string, opts?: PaginationOpts): Promise<Task[]>;
  findMaxSortOrder(listId: string): Promise<number | undefined>;
  findMinSortOrder(listId: string): Promise<number | undefined>;
  create(
    values: Partial<Task> & { userId: string; listId: string; title: string; sortOrder: number },
  ): Promise<Task>;
  update(id: string, userId: string, data: Partial<Task>): Promise<Task>;
  delete(id: string, userId: string): Promise<void>;
  updateSortOrder(id: string, userId: string, sortOrder: number): Promise<void>;
  /** `userId` limits the count to that user's tasks — pass it whenever it is known. */
  countActiveByList(listId: string, userId?: string): Promise<number>;
  countActiveByListIds(listIds: string[], userId?: string): Promise<Map<string, number>>;
  countVisibleByList(listId: string, today: string): Promise<number>;
  countVisibleByListIds(listIds: string[], today: string): Promise<Map<string, number>>;
  findByListId(listId: string, userId: string): Promise<Task[]>;
  findByTagId(tagId: string, userId: string): Promise<Task[]>;
  findWithLocation(userId: string, opts?: PaginationOpts): Promise<Task[]>;
  findContextTasks(
    userId: string,
    deviceContext: string | null,
    locationIds: string[],
  ): Promise<Task[]>;
  findDependentTaskIds(taskId: string): Promise<string[]>;
  countDependentByTaskIds(taskIds: string[]): Promise<Map<string, number>>;
  searchTasks(userId: string, query: string, tagIds?: string[]): Promise<Task[]>;
  findByUser(userId: string): Promise<Task[]>;
  findActiveByUser(userId: string): Promise<Task[]>;
  findCompletedByUser(userId: string, limit: number, offset: number): Promise<Task[]>;
  deleteMany(ids: string[], userId: string): Promise<void>;
  updateMany(ids: string[], userId: string, data: Partial<Task>): Promise<void>;
  findByIdUnchecked(id: string): Promise<Task | undefined>;
  updateUnchecked(id: string, data: Partial<Task>): Promise<Task>;
}

export type NewTaskValues = Partial<Task> & {
  userId: string;
  listId: string;
  title: string;
  sortOrder: number;
};

/**
 * Multi-row and multi-statement writes — each method is a single statement or a single
 * transaction. Kept apart from ITaskRepository so that services which only read or write
 * one task at a time don't depend on them.
 */
export interface ITaskBatchRepository {
  /** The user's tasks among `ids`; unknown and foreign ids are left out. */
  findByIds(ids: string[], userId: string): Promise<Task[]>;
  /** Inserts all tasks atomically. */
  createMany(values: NewTaskValues[]): Promise<void>;
  /** Inserts a task with its steps and tag links atomically. */
  createWithStepsAndTags(
    values: NewTaskValues,
    steps: { title: string; sortOrder: number }[],
    tagIds: string[],
  ): Promise<Task>;
  /** Atomically inserts `values` and deletes the user's task `taskId` they replace. */
  replaceWithTasks(taskId: string, userId: string, values: NewTaskValues[]): Promise<void>;
  /** Applies all sort orders in one statement; rows of other users are left alone. */
  updateSortOrders(userId: string, items: ReorderItem[]): Promise<void>;
}
