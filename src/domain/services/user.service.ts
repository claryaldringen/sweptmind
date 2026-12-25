import { isUserLocale, type User, type ClientSettings } from "../entities/user";
import { isValidTimeZone } from "./task-notifications";
import type { IUserRepository } from "../repositories/user.repository";
import type { IListRepository } from "../repositories/list.repository";
import { notFound } from "../errors";

export class UserService {
  constructor(
    private readonly userRepo: IUserRepository,
    private readonly listRepo: IListRepository,
  ) {}

  /** A list id sent by the client must point to the user's own list (null clears the setting). */
  private async assertOwnsList(listId: string | null, userId: string): Promise<void> {
    if (!listId) return;
    const list = await this.listRepo.findById(listId, userId);
    if (!list) throw notFound("list");
  }

  async getById(id: string): Promise<User | undefined> {
    return this.userRepo.findById(id);
  }

  async getCalendarToken(userId: string): Promise<string> {
    return this.userRepo.getCalendarToken(userId);
  }

  async regenerateCalendarToken(userId: string): Promise<string> {
    return this.userRepo.regenerateCalendarToken(userId);
  }

  async updateCalendarSyncAll(userId: string, syncAll: boolean): Promise<void> {
    return this.userRepo.updateCalendarSyncAll(userId, syncAll);
  }

  async getCalendarSyncAll(userId: string): Promise<boolean> {
    return this.userRepo.getCalendarSyncAll(userId);
  }

  async updateCalendarSyncDateRange(userId: string, syncDateRange: boolean): Promise<void> {
    return this.userRepo.updateCalendarSyncDateRange(userId, syncDateRange);
  }

  async getCalendarSyncDateRange(userId: string): Promise<boolean> {
    return this.userRepo.getCalendarSyncDateRange(userId);
  }

  async updateCalendarTargetListId(userId: string, listId: string | null): Promise<void> {
    await this.assertOwnsList(listId, userId);
    await this.userRepo.updateCalendarTargetListId(userId, listId);
  }

  async getCalendarTargetListId(userId: string): Promise<string | null> {
    return this.userRepo.getCalendarTargetListId(userId);
  }

  async updateOnboardingCompleted(userId: string, completed: boolean): Promise<void> {
    return this.userRepo.updateOnboardingCompleted(userId, completed);
  }

  async updateAiEnabled(userId: string, enabled: boolean): Promise<void> {
    return this.userRepo.updateAiEnabled(userId, enabled);
  }

  /** Stores the client's time zone and language; invalid values are ignored. */
  async updateClientSettings(
    userId: string,
    input: { timezone?: string | null; locale?: string | null },
  ): Promise<void> {
    const settings: ClientSettings = {};
    if (input.timezone && isValidTimeZone(input.timezone)) settings.timezone = input.timezone;
    if (isUserLocale(input.locale)) settings.locale = input.locale;
    if (Object.keys(settings).length === 0) return;
    return this.userRepo.updateClientSettings(userId, settings);
  }

  async updateLlmModel(userId: string, model: string): Promise<void> {
    return this.userRepo.updateLlmModel(userId, model);
  }

  async updateGoogleCalendarEnabled(userId: string, enabled: boolean): Promise<void> {
    await this.userRepo.updateGoogleCalendarEnabled(userId, enabled);
  }

  async getGoogleCalendarEnabled(userId: string): Promise<boolean> {
    return this.userRepo.getGoogleCalendarEnabled(userId);
  }

  async updateGoogleCalendarDirection(userId: string, direction: string): Promise<void> {
    await this.userRepo.updateGoogleCalendarDirection(userId, direction);
  }

  async getGoogleCalendarDirection(userId: string): Promise<string> {
    return this.userRepo.getGoogleCalendarDirection(userId);
  }

  async updateGoogleCalendarTargetListId(userId: string, listId: string | null): Promise<void> {
    await this.assertOwnsList(listId, userId);
    await this.userRepo.updateGoogleCalendarTargetListId(userId, listId);
  }

  async getGoogleCalendarTargetListId(userId: string): Promise<string | null> {
    return this.userRepo.getGoogleCalendarTargetListId(userId);
  }

  async getGoogleCalendarSettings(userId: string) {
    return this.userRepo.getGoogleCalendarSettings(userId);
  }

  async updateGoogleCalendarSyncToken(userId: string, syncToken: string | null): Promise<void> {
    await this.userRepo.updateGoogleCalendarSyncToken(userId, syncToken);
  }

  async updateGoogleCalendarChannel(
    userId: string,
    channelId: string | null,
    expiry: Date | null,
  ): Promise<void> {
    await this.userRepo.updateGoogleCalendarChannel(userId, channelId, expiry);
  }

  async updateSharingDefaultList(userId: string, listId: string | null): Promise<void> {
    await this.assertOwnsList(listId, userId);
    await this.userRepo.updateSharingDefaultList(userId, listId);
  }
}
