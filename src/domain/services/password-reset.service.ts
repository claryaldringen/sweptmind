import { createHash, randomBytes } from "crypto";
import { isUserLocale, type UserLocale } from "../entities/user";
import type { IMailer, MailMessage } from "../ports/mailer";
import type { IPasswordResetTokenRepository } from "../repositories/password-reset-token.repository";
import type { IUserRepository } from "../repositories/user.repository";
import type { IPasswordHasher } from "./auth.service";

/** How long a reset link works */
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

/** 32 random bytes as base64url */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type PasswordResetMail =
  /** Link to set a new password */
  | { kind: "reset"; locale: UserLocale; resetUrl: string; expiresInMinutes: number }
  /** The account has no password (it signs in with Google) – say so instead of a link */
  | { kind: "no-password"; locale: UserLocale; loginUrl: string };

/** Writes the e-mail in the recipient's language; the service only says what to announce. */
export type PasswordResetMailComposer = (mail: PasswordResetMail) => Omit<MailMessage, "to">;

export interface PasswordResetUserStore extends Pick<IUserRepository, "findByEmail"> {
  /** Language reported by the user's client (null = unknown) */
  getLocale(userId: string): Promise<string | null>;
}

export interface PasswordResetDeps {
  users: PasswordResetUserStore;
  tokens: IPasswordResetTokenRepository;
  hasher: IPasswordHasher;
  mailer: IMailer;
  composeMail: PasswordResetMailComposer;
  /** Public address of the app without a trailing slash (AUTH_URL); null = not set */
  getBaseUrl: () => string | null;
  now?: () => Date;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class PasswordResetService {
  private readonly now: () => Date;

  constructor(private readonly deps: PasswordResetDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** Without a mail server or the app's public address no link can reach the user. */
  isAvailable(): boolean {
    return this.deps.mailer.isConfigured() && this.deps.getBaseUrl() !== null;
  }

  /**
   * Sends the reset link if there is an account to send it to. Resolves the same way
   * whether or not the account exists – the caller must answer identically (and should
   * not wait for this promise, so the response time says nothing either).
   *
   * An account without a password (Google sign-in only) gets an e-mail saying that it
   * signs in with Google; no token is created for it.
   *
   * @param fallbackLocale language of the request, used when the account has none stored
   */
  async requestReset(email: string, fallbackLocale: UserLocale): Promise<void> {
    const baseUrl = this.deps.getBaseUrl();
    if (!this.deps.mailer.isConfigured() || baseUrl === null) return;

    const user = await this.deps.users.findByEmail(email.trim());
    if (!user?.email) return;

    const stored = await this.deps.users.getLocale(user.id);
    const locale = isUserLocale(stored) ? stored : fallbackLocale;

    if (!user.hashedPassword) {
      const mail = this.deps.composeMail({
        kind: "no-password",
        locale,
        loginUrl: `${baseUrl}/login`,
      });
      await this.deps.mailer.send({ ...mail, to: user.email });
      return;
    }

    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(this.now().getTime() + PASSWORD_RESET_TTL_MS);
    await this.deps.tokens.replaceForUser(user.id, hashToken(token), expiresAt);

    const mail = this.deps.composeMail({
      kind: "reset",
      locale,
      resetUrl: `${baseUrl}/reset-password?token=${token}`,
      expiresInMinutes: PASSWORD_RESET_TTL_MS / 60_000,
    });
    try {
      await this.deps.mailer.send({ ...mail, to: user.email });
    } catch (err) {
      // Nobody will ever see this token – don't leave it valid
      await this.deps.tokens.deleteForUser(user.id).catch(() => {});
      throw err;
    }
  }

  /** For showing "this link no longer works" before the user types a new password. */
  async isTokenValid(token: string): Promise<boolean> {
    if (!TOKEN_PATTERN.test(token)) return false;
    return (await this.deps.tokens.findUserId(hashToken(token), this.now())) !== null;
  }

  /**
   * Sets the new password and uses the token up. false = the token is unknown, expired
   * or already used. Sessions issued under the old password end by themselves: they
   * carry its fingerprint (src/lib/session-version.ts).
   */
  async resetPassword(token: string, newPassword: string): Promise<boolean> {
    if (!TOKEN_PATTERN.test(token)) return false;
    const tokenHash = hashToken(token);

    // Checked first so that a wrong token doesn't cost a password hash
    if ((await this.deps.tokens.findUserId(tokenHash, this.now())) === null) return false;
    const hashedPassword = await this.deps.hasher.hash(newPassword);

    // One atomic step: only the request that actually takes the token changes the
    // password, and a failure leaves both the token and the old password in place
    const userId = await this.deps.tokens.consumeAndSetPassword(
      tokenHash,
      this.now(),
      hashedPassword,
    );
    return userId !== null;
  }
}
