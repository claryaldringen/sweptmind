export interface ITaskOwnershipRepository {
  /** Of the given task ids, those that belong to the user. */
  findOwnedIds(taskIds: string[], userId: string): Promise<Set<string>>;
}
