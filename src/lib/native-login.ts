import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Signing in to the native app through the system browser (Google refuses OAuth inside
 * an app's WebView): the app keeps a random verifier and opens /native-login with its
 * SHA-256 (the challenge); after the browser sign-in, the app gets a short-lived code
 * bound to that challenge and trades it, with the verifier, for a session. Another app
 * catching the com.sweptmind.app:// link can't use the code without the verifier.
 *
 * The code is issued only after the user confirms in the browser (any app can open
 * /native-login with its own challenge) and works once: issued codes are remembered in this
 * process until they are used or expire. A restart or a second server process therefore only
 * fails sign-ins in flight (the app shows "try again"); it never makes a code usable twice.
 */

const CODE_TTL_MS = 5 * 60 * 1000;
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/; // base64url SHA-256

export const NATIVE_CHALLENGE_COOKIE = "sweptmind-native-challenge";
export const NATIVE_REDIRECT_URL = "com.sweptmind.app://auth";

/** Bounds the memory held for codes nobody came back for. */
const MAX_PENDING_CODES = 10_000;

/** Code id → expiry, shared by every bundle of this process (pages mint, the auth route redeems). */
const pendingCodes: Map<string, number> = ((
  globalThis as { __sweptmindNativeLoginCodes?: Map<string, number> }
).__sweptmindNativeLoginCodes ??= new Map());

function rememberCode(id: string, expiresAt: number, now: number): void {
  for (const [key, expiry] of pendingCodes) {
    if (expiry < now) pendingCodes.delete(key);
  }
  while (pendingCodes.size >= MAX_PENDING_CODES) {
    // Maps iterate in insertion order — drop the oldest
    pendingCodes.delete(pendingCodes.keys().next().value as string);
  }
  pendingCodes.set(id, expiresAt);
}

export function isValidChallenge(value: unknown): value is string {
  return typeof value === "string" && CHALLENGE_RE.test(value);
}

export function challengeFromVerifier(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`native-login:${payload}`).digest("base64url");
}

export function createNativeLoginCode(
  userId: string,
  challenge: string,
  secret: string,
  now = Date.now(),
): string {
  const id = randomBytes(16).toString("base64url");
  const expiresAt = now + CODE_TTL_MS;
  rememberCode(id, expiresAt, now);
  const payload = Buffer.from(
    JSON.stringify({ u: userId, c: challenge, e: expiresAt, j: id }),
  ).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

/**
 * The user the code was issued for, or null when it's forged, expired, already used or the
 * verifier differs. A successful check uses the code up.
 */
export function verifyNativeLoginCode(
  code: string,
  verifier: string,
  secret: string,
  now = Date.now(),
): string | null {
  const parts = code.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;

  const expected = Buffer.from(sign(payload, secret));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  let data: { u?: unknown; c?: unknown; e?: unknown; j?: unknown };
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (
    typeof data.u !== "string" ||
    typeof data.c !== "string" ||
    typeof data.e !== "number" ||
    typeof data.j !== "string"
  ) {
    return null;
  }
  if (now > data.e) return null;
  if (challengeFromVerifier(verifier) !== data.c) return null;
  // Single use: delete() is true only for the first redeemer (no await in between)
  if (!pendingCodes.delete(data.j)) return null;
  return data.u;
}
