import { eq, and, or, gt, lt, asc, isNull, sql } from "drizzle-orm";
import type { Database } from "@/server/db";
import * as schema from "@/server/db/schema";
import type { User, CreateUserInput, ClientSettings } from "@/domain/entities/user";
import type { IUserRepository } from "@/domain/repositories/user.repository";
import { hashToken } from "@/lib/crypto";

export class DrizzleUserRepository implements IUserRepository {
  constructor(private readonly db: Database) {}

  async findById(id: string): Promise<User | undefined> {
    return this.db.query.users.findFirst({
      where: eq(schema.users.id, id),
    });
  }

  async findByEmail(email: string): Promise<User | undefined> {
    // Case-insensitive, preferring the exact spelling — see IUserRepository.findByEmail
    const [user] = await this.db
      .select()
      .from(schema.users)
      .where(sql`lower(${schema.users.email}) = ${email.toLowerCase()}`)
      .orderBy(sql`(${schema.users.email} = ${email}) desc`, asc(schema.users.createdAt))
      .limit(1);
    return user;
  }

  async create(input: CreateUserInput): Promise<User> {
    const [user] = await this.db.insert(schema.users).values(input).returning();
    return user;
  }

  async delete(userId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [user] = await tx
        .delete(schema.users)
        .where(eq(schema.users.id, userId))
        .returning({ email: schema.users.email });
      // Password reset tokens are keyed by email, not by a foreign key
      if (user?.email) {
        await tx
          .delete(schema.verificationTokens)
          .where(eq(schema.verificationTokens.identifier, user.email));
      }
    });
  }

  async findByCalendarToken(token: string): Promise<User | undefined> {
    return this.db.query.users.findFirst({
      where: eq(schema.users.calendarToken, token),
    });
  }

  async getCalendarToken(userId: string): Promise<string> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
    });
    if (user?.calendarToken) return user.calendarToken;
    const token = crypto.randomUUID();
    await this.db
      .update(schema.users)
      .set({ calendarToken: token })
      .where(eq(schema.users.id, userId));
    return token;
  }

  async regenerateCalendarToken(userId: string): Promise<string> {
    const token = crypto.randomUUID();
    await this.db
      .update(schema.users)
      .set({ calendarToken: token })
      .where(eq(schema.users.id, userId));
    return token;
  }

  async updateCalendarSyncAll(userId: string, syncAll: boolean): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ calendarSyncAll: syncAll })
      .where(eq(schema.users.id, userId));
  }

  async getCalendarSyncAll(userId: string): Promise<boolean> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
      columns: { calendarSyncAll: true },
    });
    return user?.calendarSyncAll ?? false;
  }

  async updateCalendarSyncDateRange(userId: string, syncDateRange: boolean): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ calendarSyncDateRange: syncDateRange })
      .where(eq(schema.users.id, userId));
  }

  async getCalendarSyncDateRange(userId: string): Promise<boolean> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
      columns: { calendarSyncDateRange: true },
    });
    return user?.calendarSyncDateRange ?? false;
  }

  async updateOnboardingCompleted(userId: string, completed: boolean): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ onboardingCompleted: completed })
      .where(eq(schema.users.id, userId));
  }

  async updatePassword(userId: string, hashedPassword: string): Promise<void> {
    await this.db.update(schema.users).set({ hashedPassword }).where(eq(schema.users.id, userId));
  }

  async createPasswordResetToken(email: string): Promise<string | null> {
    const user = await this.findByEmail(email);
    if (!user) return null;

    const token = crypto.randomUUID();
    const hashedTokenValue = hashToken(token);
    const expires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    // The token belongs to the account's stored e-mail, however the request spelled it
    const identifier = user.email ?? email;

    // Delete any existing tokens for this email
    await this.db
      .delete(schema.verificationTokens)
      .where(eq(schema.verificationTokens.identifier, identifier));

    await this.db.insert(schema.verificationTokens).values({
      identifier,
      token: hashedTokenValue,
      expires,
    });

    // Return the plain token (for email link); only the hash is stored in DB
    return token;
  }

  async validatePasswordResetToken(token: string): Promise<string | null> {
    const hashedTokenValue = hashToken(token);
    const result = await this.db.query.verificationTokens.findFirst({
      where: and(
        eq(schema.verificationTokens.token, hashedTokenValue),
        gt(schema.verificationTokens.expires, new Date()),
      ),
    });
    return result?.identifier ?? null;
  }

  async deletePasswordResetToken(token: string): Promise<void> {
    const hashedTokenValue = hashToken(token);
    await this.db
      .delete(schema.verificationTokens)
      .where(eq(schema.verificationTokens.token, hashedTokenValue));
  }

  async updateAiEnabled(userId: string, enabled: boolean): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ aiEnabled: enabled })
      .where(eq(schema.users.id, userId));
  }

  async updateClientSettings(userId: string, settings: ClientSettings): Promise<void> {
    await this.db.update(schema.users).set(settings).where(eq(schema.users.id, userId));
  }

  async updateLlmModel(userId: string, model: string): Promise<void> {
    await this.db.update(schema.users).set({ llmModel: model }).where(eq(schema.users.id, userId));
  }

  async updateCalendarTargetListId(userId: string, listId: string | null): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ calendarTargetListId: listId })
      .where(eq(schema.users.id, userId));
  }

  async getCalendarTargetListId(userId: string): Promise<string | null> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
      columns: { calendarTargetListId: true },
    });
    return user?.calendarTargetListId ?? null;
  }

  async updateGoogleCalendarEnabled(userId: string, enabled: boolean): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ googleCalendarEnabled: enabled })
      .where(eq(schema.users.id, userId));
  }

  async getGoogleCalendarEnabled(userId: string): Promise<boolean> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
      columns: { googleCalendarEnabled: true },
    });
    return user?.googleCalendarEnabled ?? false;
  }

  async updateGoogleCalendarDirection(userId: string, direction: string): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ googleCalendarDirection: direction })
      .where(eq(schema.users.id, userId));
  }

  async getGoogleCalendarDirection(userId: string): Promise<string> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
      columns: { googleCalendarDirection: true },
    });
    return user?.googleCalendarDirection ?? "both";
  }

  async updateGoogleCalendarSyncToken(userId: string, syncToken: string | null): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ googleCalendarSyncToken: syncToken })
      .where(eq(schema.users.id, userId));
  }

  async updateGoogleCalendarChannel(
    userId: string,
    channelId: string | null,
    expiry: Date | null,
  ): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ googleCalendarChannelId: channelId, googleCalendarChannelExpiry: expiry })
      .where(eq(schema.users.id, userId));
  }

  async updateGoogleCalendarTargetListId(userId: string, listId: string | null): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ googleCalendarTargetListId: listId })
      .where(eq(schema.users.id, userId));
  }

  async getGoogleCalendarTargetListId(userId: string): Promise<string | null> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
      columns: { googleCalendarTargetListId: true },
    });
    return user?.googleCalendarTargetListId ?? null;
  }

  async getGoogleCalendarSettings(userId: string): Promise<{
    enabled: boolean;
    direction: string;
    calendarId: string;
    syncToken: string | null;
    channelId: string | null;
    channelExpiry: Date | null;
    targetListId: string | null;
    syncAll: boolean;
    syncDateRange: boolean;
    timeZone: string | null;
  }> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
      columns: {
        googleCalendarEnabled: true,
        googleCalendarDirection: true,
        googleCalendarId: true,
        googleCalendarSyncToken: true,
        googleCalendarChannelId: true,
        googleCalendarChannelExpiry: true,
        googleCalendarTargetListId: true,
        calendarSyncAll: true,
        calendarSyncDateRange: true,
        timezone: true,
      },
    });
    return {
      enabled: user?.googleCalendarEnabled ?? false,
      direction: user?.googleCalendarDirection ?? "both",
      calendarId: user?.googleCalendarId ?? "primary",
      syncToken: user?.googleCalendarSyncToken ?? null,
      channelId: user?.googleCalendarChannelId ?? null,
      channelExpiry: user?.googleCalendarChannelExpiry ?? null,
      targetListId: user?.googleCalendarTargetListId ?? null,
      syncAll: user?.calendarSyncAll ?? false,
      syncDateRange: user?.calendarSyncDateRange ?? false,
      timeZone: user?.timezone ?? null,
    };
  }

  /** Language reported by the user's client (null = unknown); used to localise notifications. */
  async getLocale(userId: string): Promise<string | null> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
      columns: { locale: true },
    });
    return user?.locale ?? null;
  }

  async getTimeZone(userId: string): Promise<string | null> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
      columns: { timezone: true },
    });
    return user?.timezone ?? null;
  }

  async updateSharingDefaultList(userId: string, listId: string | null): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ sharingDefaultListId: listId })
      .where(eq(schema.users.id, userId));
  }

  async findUsersWithGoogleCalendarEnabled(): Promise<Array<{ id: string }>> {
    return this.db.query.users.findMany({
      where: eq(schema.users.googleCalendarEnabled, true),
      columns: { id: true },
    });
  }

  /**
   * Users whose webhook channel has to be (re)registered: it expires before `before`, or
   * there is none — e.g. after a registration that failed.
   */
  async findUsersWithExpiringChannels(
    before: Date,
  ): Promise<Array<{ id: string; googleCalendarChannelId: string | null }>> {
    return this.db.query.users.findMany({
      where: and(
        eq(schema.users.googleCalendarEnabled, true),
        or(
          isNull(schema.users.googleCalendarChannelId),
          isNull(schema.users.googleCalendarChannelExpiry),
          lt(schema.users.googleCalendarChannelExpiry, before),
        ),
      ),
      columns: { id: true, googleCalendarChannelId: true },
    });
  }
}
