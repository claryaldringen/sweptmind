import type { List } from "../entities/list";
import type { CreateListInput, UpdateListInput, ReorderItem } from "../entities/list";
import type { IListRepository } from "../repositories/list.repository";
import type { IListGroupRepository } from "../repositories/list-group.repository";
import type { ILocationRepository } from "../repositories/location.repository";

export class ListService {
  constructor(
    private readonly listRepo: IListRepository,
    private readonly groupRepo: IListGroupRepository,
    private readonly locationRepo: ILocationRepository,
  ) {}

  /** Ids sent by the client must point to the user's own rows. */
  private async assertOwnsGroup(groupId: string, userId: string): Promise<void> {
    const group = await this.groupRepo.findById(groupId, userId);
    if (!group) throw new Error("List group not found");
  }

  private async assertOwnsLocation(locationId: string, userId: string): Promise<void> {
    const location = await this.locationRepo.findById(locationId, userId);
    if (!location) throw new Error("Location not found");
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
    await this.listRepo.deleteNonDefault(id, userId);
    return true;
  }

  async deleteMany(ids: string[], userId: string): Promise<boolean> {
    await this.listRepo.deleteManyNonDefault(ids, userId);
    return true;
  }

  async reorder(userId: string, items: ReorderItem[]): Promise<boolean> {
    await this.listRepo.reorder(userId, items);
    return true;
  }
}
