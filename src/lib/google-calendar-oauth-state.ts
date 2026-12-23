import { randomBytes } from "node:crypto";
import { safeEqual } from "./safe-compare";

/**
 * CSRF protection of the Google Calendar OAuth flow: `state` sent to Google is a random
 * nonce, remembered in an httpOnly cookie together with the user who started the flow.
 * The callback accepts the code only if the nonce comes back, in the same browser, while
 * the same user is still signed in — the user id is never read from the query string.
 */
export const GCAL_STATE_COOKIE = "sweptmind-gcal-state";
export const GCAL_STATE_MAX_AGE_S = 600;

const NONCE_RE = /^[a-f0-9]{64}$/;

export function createGcalOAuthState(userId: string): { state: string; cookieValue: string } {
  const state = randomBytes(32).toString("hex");
  return { state, cookieValue: `${state}.${userId}` };
}

export function verifyGcalOAuthState(input: {
  state: string | null | undefined;
  cookieValue: string | null | undefined;
  sessionUserId: string | null | undefined;
}): boolean {
  const { state, cookieValue, sessionUserId } = input;
  if (!state || !cookieValue || !sessionUserId) return false;

  const separator = cookieValue.indexOf(".");
  if (separator < 0) return false;
  const nonce = cookieValue.slice(0, separator);
  const cookieUserId = cookieValue.slice(separator + 1);

  if (!NONCE_RE.test(nonce)) return false;
  return safeEqual(nonce, state) && safeEqual(cookieUserId, sessionUserId);
}
