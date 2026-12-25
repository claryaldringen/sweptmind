import { NextRequest, NextResponse } from "next/server";

interface RateLimitEntry {
  timestamps: number[];
  /** Window of the limit this entry belongs to — the sweep must keep that much history */
  windowMs: number;
}

export interface RateLimitOptions {
  maxRequests: number;
  windowMs?: number;
}

const DEFAULT_WINDOW_MS = 60_000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

const store = new Map<string, RateLimitEntry>();

/** Drops timestamps that fell out of their own key's window, and keys left empty. */
export function sweepRateLimitStore(now = Date.now()): void {
  for (const [key, entry] of store) {
    entry.timestamps = entry.timestamps.filter((t) => now - t < entry.windowMs);
    if (entry.timestamps.length === 0) store.delete(key);
  }
}

const sweepTimer = setInterval(() => sweepRateLimitStore(), SWEEP_INTERVAL_MS);
// Don't keep the process (tests, scripts) alive just for the sweep
sweepTimer.unref?.();

/** Limits with different sizes must not share history, even for the same identifier. */
function storeKey(identifier: string, maxRequests: number, windowMs: number): string {
  return `${identifier}|${maxRequests}/${windowMs}`;
}

export function getClientIp(headers: Headers): string {
  return (
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown"
  );
}

/**
 * Sliding window rate limiter (in memory, per process).
 * Records the attempt and returns true when it is allowed, false when the limit is exceeded.
 */
export function checkRateLimit(
  identifier: string,
  { maxRequests, windowMs = DEFAULT_WINDOW_MS }: RateLimitOptions,
): boolean {
  const key = storeKey(identifier, maxRequests, windowMs);
  const now = Date.now();

  let entry = store.get(key);
  if (!entry) {
    entry = { timestamps: [], windowMs };
    store.set(key, entry);
  }

  // Remove timestamps outside the window
  entry.timestamps = entry.timestamps.filter((t) => now - t < windowMs);

  if (entry.timestamps.length >= maxRequests) return false;

  entry.timestamps.push(now);
  return true;
}

/** Forgets the attempts of one identifier under one limit (e.g. after a successful sign-in). */
export function resetRateLimit(
  identifier: string,
  { maxRequests, windowMs = DEFAULT_WINDOW_MS }: RateLimitOptions,
): void {
  store.delete(storeKey(identifier, maxRequests, windowMs));
}

/**
 * Sliding window rate limiter.
 * Returns null if allowed, or a 429 Response if rate limit exceeded.
 *
 * When `key` is provided it is used instead of the client IP,
 * enabling per-user or per-email rate limiting.
 */
export function rateLimit(
  request: NextRequest,
  { maxRequests, windowMs = DEFAULT_WINDOW_MS, key }: RateLimitOptions & { key?: string },
): NextResponse | null {
  const identifier = key ?? getClientIp(request.headers);
  if (checkRateLimit(identifier, { maxRequests, windowMs })) return null;
  return NextResponse.json({ error: "Too many requests" }, { status: 429 });
}
