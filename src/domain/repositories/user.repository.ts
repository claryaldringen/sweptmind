import type { User, CreateUserInput, ClientSettings } from "../entities/user";

export interface IUserRepository {
  findById(id: string): Promise<User | undefined>;
  /**
   * Ignores letter case (accounts created before e-mails were lower-cased keep their
   * spelling); if more accounts differ only by case, the exact spelling wins.
   */
  findByEmail(email: string): Promise<User | undefined>;
  create(input: CreateUserInput): Promise<User>;
  /** Deletes the user; everything owned by them goes along via ON DELETE CASCADE. */
  delete(userId: string): Promise<void>;
  findByCalendarToken(token: string): Promise<User | undefined>;
  getCalendarToken(userId: string): Promise<string>;
  regenerateCalendarToken(userId: string): Promise<string>;
  updateCalendarSyncAll(userId: string, syncAll: boolean): Promise<void>;
  getCalendarSyncAll(userId: string): Promise<boolean>;
  updateCalendarSyncDateRange(userId: string, syncDateRange: boolean): Promise<void>;
  getCalendarSyncDateRange(userId: string): Promise<boolean>;
  updateCalendarTargetListId(userId: string, listId: string | null): Promise<void>;
  getCalendarTargetListId(userId: string): Promise<string | null>;
  updateOnboardingCompleted(userId: string, completed: boolean): Promise<void>;
  updatePassword(userId: string, hashedPassword: string): Promise<void>;
  createPasswordResetToken(email: string): Promise<string | null>;
  validatePasswordResetToken(token: string): Promise<string | null>;
  deletePasswordResetToken(token: string): Promise<void>;
  updateAiEnabled(userId: string, enabled: boolean): Promise<void>;
  updateClientSettings(userId: string, settings: ClientSettings): Promise<void>;
  updateLlmModel(userId: string, model: string): Promise<void>;
  updateGoogleCalendarEnabled(userId: string, enabled: boolean): Promise<void>;
  getGoogleCalendarEnabled(userId: string): Promise<boolean>;
  updateGoogleCalendarDirection(userId: string, direction: string): Promise<void>;
  getGoogleCalendarDirection(userId: string): Promise<string>;
  updateGoogleCalendarSyncToken(userId: string, syncToken: string | null): Promise<void>;
  updateGoogleCalendarChannel(
    userId: string,
    channelId: string | null,
    expiry: Date | null,
  ): Promise<void>;
  updateGoogleCalendarTargetListId(userId: string, listId: string | null): Promise<void>;
  getGoogleCalendarTargetListId(userId: string): Promise<string | null>;
  getGoogleCalendarSettings(userId: string): Promise<{
    enabled: boolean;
    direction: string;
    calendarId: string;
    syncToken: string | null;
    channelId: string | null;
    channelExpiry: Date | null;
    targetListId: string | null;
    syncAll: boolean;
    syncDateRange: boolean;
    /** User's IANA time zone reported by the client (null = unknown) */
    timeZone?: string | null;
  }>;
  findUsersWithGoogleCalendarEnabled(): Promise<Array<{ id: string }>>;
  /** IANA time zone reported by the user's client (null = unknown). */
  getTimeZone(userId: string): Promise<string | null>;
  findUsersWithExpiringChannels(
    before: Date,
  ): Promise<Array<{ id: string; googleCalendarChannelId: string | null }>>;
  updateSharingDefaultList(userId: string, listId: string | null): Promise<void>;
}
