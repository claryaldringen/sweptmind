import type { List, ReorderItem } from "../entities/list";

export interface IListRepository {
  findDefault(userId: string): Promise<List | undefined>;
  findById(id: string, userId: string): Promise<List | undefined>;
  findByIds(ids: string[], userId: string): Promise<List[]>;
  findByUser(userId: string): Promise<List[]>;
  findByGroup(groupId: string, userId: string): Promise<List[]>;
  findMaxSortOrder(userId: string): Promise<number | undefined>;
  create(
    values: Partial<List> & { userId: string; name: string; sortOrder: number },
  ): Promise<List>;
  update(id: string, userId: string, data: Partial<List>): Promise<List>;
  deleteNonDefault(id: string, userId: string): Promise<void>;
  /** Sets the sort order of the user's lists in one statement; foreign ids are ignored. */
  reorder(userId: string, items: ReorderItem[]): Promise<void>;
  ungroupByGroupId(groupId: string, userId: string): Promise<void>;
  deleteManyNonDefault(ids: string[], userId: string): Promise<void>;
}
