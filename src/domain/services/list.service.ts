import type { List } from "../entities/list";
import type { CreateListInput, UpdateListInput, ReorderItem } from "../entities/list";
import type { IListRepository } from "../repositories/list.repository";
import type { IListGroupRepository } from "../repositories/list-group.repository";
import type { ILocationRepository } from "../repositories/location.repository";
import type { ITaskRepository } from "../repositories/task.repository";
import { notFound } from "../errors";

export class ListService {
  constructor(
    private readonly listRepo: IListRepository,
    private readonly groupRepo: IListGroupRepository,
    private readonly locationRepo: ILocationRepository,
    private readonly taskRepo?: Pick<ITaskRepository, "findByList">,
    /** Removes attachment files from disk; their rows go with the tasks by cascade. */
    private readonly attachmentFiles?: {
      deleteFilesForTasks(userId: string, taskIds: string[]): Promise<number>;
    },
  ) {}

  /** The tasks of a list are deleted with it by cascade — their files have to go first. */
  private async deleteAttachmentFiles(listIds: string[], userId: string): Promise<void> {
    if (!this.taskRepo || !this.attachmentFiles) return;
    for (const listId of listIds) {
      // The default list is never deleted, so its files must stay
      const list = await this.listRepo.findById(listId, userId);
      if (!list || list.isDefault) continue;
      const tasks = await this.taskRepo.findByList(listId, userId);
      if (tasks.length > 0) {
        await this.attachmentFiles.deleteFilesForTasks(
          userId,
          tasks.map((task) => task.id),
        );
      }
    }
  }

  /** Ids sent by the client must point to the user's own rows. */
  private async assertOwnsGroup(groupId: string, userId: string): Promise<void> {
    const group = await this.groupRepo.findById(groupId, userId);
    if (!group) throw notFound("listGroup");
  }

  private async assertOwnsLocation(locationId: string, userId: string): Promise<void> {
    const location = await this.locationRepo.findById(locationId, userId);
    if (!location) throw notFound("location");
  }

  async getDefault(userId: string): Promise<List | undefined> {
    return this.listRepo.findDefault(userId);
  }

  async getById(id: string, userId: string): Promise<List | undefined> {
    return this.listRepo.findById(id, userId);
  }

  async getByUser(userId: string): Promise<List[]> {
    return this.listRepo.findByUser(userId);
  }

  async getByGroup(groupId: string, userId: string): Promise<List[]> {
    return this.listRepo.findByGroup(groupId, userId);
  }

  async create(userId: string, input: CreateListInput): Promise<List> {
    if (input.groupId) await this.assertOwnsGroup(input.groupId, userId);

    const maxSort = await this.listRepo.findMaxSortOrder(userId);
    const sortOrder = (maxSort ?? -1) + 1;

    return this.listRepo.create({
      ...(input.id ? { id: input.id } : {}),
      userId,
      name: input.name,
      icon: input.icon ?? null,
      themeColor: input.themeColor ?? null,
      groupId: input.groupId ?? null,
      sortOrder,
    });
  }

  async update(id: string, userId: string, input: UpdateListInput): Promise<List> {
    if (input.groupId) await this.assertOwnsGroup(input.groupId, userId);
    if (input.locationId) await this.assertOwnsLocation(input.locationId, userId);

    const updates: Partial<List> = {};
    if (input.name != null) updates.name = input.name;
    if (input.icon !== undefined) updates.icon = input.icon ?? null;
    if (input.themeColor !== undefined) updates.themeColor = input.themeColor ?? null;
    if (input.groupId !== undefined) updates.groupId = input.groupId ?? null;
    if (input.locationId !== undefined) updates.locationId = input.locationId ?? null;
    if (input.locationRadius !== undefined) updates.locationRadius = input.locationRadius ?? null;
    if (input.deviceContext !== undefined) updates.deviceContext = input.deviceContext ?? null;

    return this.listRepo.update(id, userId, updates);
  }

  async delete(id: string, userId: string): Promise<boolean> {
    await this.deleteAttachmentFiles([id], userId);
    await this.listRepo.deleteNonDefault(id, userId);
    return true;
  }

  async deleteMany(ids: string[], userId: string): Promise<boolean> {
    await this.deleteAttachmentFiles(ids, userId);
    await this.listRepo.deleteManyNonDefault(ids, userId);
    return true;
  }

  async reorder(userId: string, items: ReorderItem[]): Promise<boolean> {
    await this.listRepo.reorder(userId, items);
    return true;
  }
}
