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
   * Uses the token up: returns its user and deletes it in one step, so of two requests
   * with the same token only one gets the user. null = unknown, expired or already used.
   */
  consume(tokenHash: string, now: Date): Promise<string | null>;
  deleteForUser(userId: string): Promise<void>;
}
