/**
 * Stores only hashes of password reset tokens – the token itself exists just in the
 * e-mail. A user has at most one valid token.
 */
export interface IPasswordResetTokenRepository {
  /** Stores the token and drops every older one of that user. */
  replaceForUser(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  /** The user a still valid token belongs to; the token stays usable. */
  findUserId(tokenHash: string, now: Date): Promise<string | null>;
  /**
   * Uses the token up and stores the user's new password hash – both or neither. Of two
   * requests with the same token only one changes the password; if storing the password
   * fails, the token stays usable. Returns the user, null = the token is unknown, expired
   * or already used (or its account no longer exists).
   */
  consumeAndSetPassword(
    tokenHash: string,
    now: Date,
    hashedPassword: string,
  ): Promise<string | null>;
  deleteForUser(userId: string): Promise<void>;
}
