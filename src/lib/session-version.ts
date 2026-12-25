import { createHmac } from "node:crypto";

/**
 * Revoking JWT sessions without a sessions table: every token carries a fingerprint of
 * the password hash it was issued under. Changing or resetting the password changes the
 * fingerprint, so all older tokens stop matching.
 */
export function sessionVersion(hashedPassword: string | null | undefined, secret: string): string {
  return createHmac("sha256", secret)
    .update(`session-version:${hashedPassword ?? ""}`)
    .digest("base64url")
    .slice(0, 22);
}

export type SessionVersionCheck =
  /** Token is fine; `version` is what it should carry from now on */
  { valid: true; version: string } | { valid: false };

/**
 * @param tokenVersion the fingerprint stored in the token (undefined for tokens issued
 *   before fingerprints existed — those are adopted, not signed out)
 * @param currentVersion the fingerprint of the account's current password
 * @param isSignIn a token just being issued takes the current fingerprint
 */
export function checkSessionVersion(
  tokenVersion: string | undefined,
  currentVersion: string,
  isSignIn: boolean,
): SessionVersionCheck {
  if (isSignIn || tokenVersion === undefined) return { valid: true, version: currentVersion };
  if (tokenVersion !== currentVersion) return { valid: false };
  return { valid: true, version: currentVersion };
}
