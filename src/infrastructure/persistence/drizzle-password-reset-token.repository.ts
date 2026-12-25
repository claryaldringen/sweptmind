import { and, eq, gt, like, lt } from "drizzle-orm";
import type { Database } from "@/server/db";
import * as schema from "@/server/db/schema";
import type { IPasswordResetTokenRepository } from "@/domain/repositories/password-reset-token.repository";

/**
 * Reset tokens live in `verification_tokens` under their own identifier, so they can't
 * be mistaken for Auth.js sign-in tokens (whose identifier is a bare e-mail address).
 * The table has no foreign key to users – DrizzleUserRepository.delete removes the rows.
 */
const PREFIX = "password-reset:";

export function passwordResetIdentifier(userId: string): string {
  return `${PREFIX}${userId}`;
}

export class DrizzlePasswordResetTokenRepository implements IPasswordResetTokenRepository {
  constructor(private readonly db: Database) {}

  async replaceForUser(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    const identifier = passwordResetIdentifier(userId);
    const tokens = schema.verificationTokens;
    await this.db.transaction(async (tx) => {
      await tx.delete(tokens).where(eq(tokens.identifier, identifier));
      // Nothing else ever removes links that were never opened
      await tx
        .delete(tokens)
        .where(and(like(tokens.identifier, `${PREFIX}%`), lt(tokens.expires, new Date())));
      await tx.insert(tokens).values({ identifier, token: tokenHash, expires: expiresAt });
    });
  }

  async findUserId(tokenHash: string, now: Date): Promise<string | null> {
    const tokens = schema.verificationTokens;
    const [row] = await this.db
      .select({ identifier: tokens.identifier })
      .from(tokens)
      .where(
        and(
          eq(tokens.token, tokenHash),
          like(tokens.identifier, `${PREFIX}%`),
          gt(tokens.expires, now),
        ),
      )
      .limit(1);
    return row ? row.identifier.slice(PREFIX.length) : null;
  }

  async consumeAndSetPassword(
    tokenHash: string,
    now: Date,
    hashedPassword: string,
  ): Promise<string | null> {
    const tokens = schema.verificationTokens;
    return this.db.transaction(async (tx) => {
      // DELETE locks the row: a concurrent request with the same token waits here and
      // finds nothing once this transaction commits (or the token again if it rolls back)
      const [row] = await tx
        .delete(tokens)
        .where(
          and(
            eq(tokens.token, tokenHash),
            like(tokens.identifier, `${PREFIX}%`),
            gt(tokens.expires, now),
          ),
        )
        .returning({ identifier: tokens.identifier });
      if (!row) return null;

      const userId = row.identifier.slice(PREFIX.length);
      const [user] = await tx
        .update(schema.users)
        .set({ hashedPassword })
        .where(eq(schema.users.id, userId))
        .returning({ id: schema.users.id });
      // The account was deleted in the meantime – the token is gone with it
      return user ? user.id : null;
    });
  }

  async deleteForUser(userId: string): Promise<void> {
    await this.db
      .delete(schema.verificationTokens)
      .where(eq(schema.verificationTokens.identifier, passwordResetIdentifier(userId)));
  }
}
