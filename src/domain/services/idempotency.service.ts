import type { IIdempotencyRepository } from "../repositories/idempotency.repository";
import type { IdempotentResponse } from "../entities/idempotency";

/** How long a stored answer is kept – a queued mutation can wait on a device for days */
export const IDEMPOTENCY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/** An unfinished record older than this belongs to a request that died (e.g. a restart) */
export const IDEMPOTENCY_STALE_AFTER_MS = 2 * 60 * 1000;
/** How long a repeat waits for the first request to finish before it is told to come later */
export const IDEMPOTENCY_WAIT_MS = 8_000;
const POLL_INTERVAL_MS = 200;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

/** The same mutation is still being executed by another request – retry later. */
export class IdempotencyInProgressError extends Error {
  constructor() {
    super("The same request is still being processed, try again in a moment");
    this.name = "IdempotencyInProgressError";
  }
}

/** The key was already used for another operation – a client bug, retrying cannot help. */
export class IdempotencyKeyReusedError extends Error {
  constructor() {
    super("Idempotency key was already used for a different operation");
    this.name = "IdempotencyKeyReusedError";
  }
}

export type IdempotencyClaim =
  /** First time (or the previous attempt failed): execute, then `complete` or `release` */
  | { status: "execute"; claimId: string }
  /** Already executed: answer with the stored response, do not execute */
  | { status: "replay"; response: IdempotentResponse };

export interface IdempotencyServiceOptions {
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  newClaimId?: () => string;
  waitMs?: number;
}

/**
 * Makes a mutation safe to send twice. The client names it with a key; the first request
 * with that key executes and stores its answer, every later one gets the stored answer.
 * Keys are per user – the same key from two users is two unrelated records.
 */
export class IdempotencyService {
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly newClaimId: () => string;
  private readonly waitMs: number;
  private lastCleanupAt = 0;

  constructor(
    private readonly repo: IIdempotencyRepository,
    options: IdempotencyServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.newClaimId = options.newClaimId ?? (() => crypto.randomUUID());
    this.waitMs = options.waitMs ?? IDEMPOTENCY_WAIT_MS;
  }

  /**
   * Decides what to do with a keyed mutation. When the same key is being executed right
   * now, waits for it for a while; if it does not finish, throws `IdempotencyInProgressError`.
   */
  async claim(userId: string, key: string, operationName: string): Promise<IdempotencyClaim> {
    this.cleanUpOccasionally();

    const claimId = this.newClaimId();
    let waited = 0;

    for (;;) {
      const createdAt = this.now();
      const input = { userId, key, operationName, claimId, createdAt };
      if (await this.repo.insertPending(input)) return { status: "execute", claimId };

      const existing = await this.repo.find(userId, key);
      if (existing) {
        if (existing.operationName !== operationName) throw new IdempotencyKeyReusedError();
        if (existing.response !== null) return { status: "replay", response: existing.response };

        const staleBefore = new Date(createdAt.getTime() - IDEMPOTENCY_STALE_AFTER_MS);
        if (
          existing.createdAt < staleBefore &&
          (await this.repo.takeOverStale(input, staleBefore))
        ) {
          return { status: "execute", claimId };
        }
      }
      // No record = the first attempt failed and released the key in between: try to take it

      if (waited >= this.waitMs) throw new IdempotencyInProgressError();
      await this.sleep(POLL_INTERVAL_MS);
      waited += POLL_INTERVAL_MS;
    }
  }

  /** The mutation went through: remember its answer for repeats. */
  async complete(
    userId: string,
    key: string,
    claimId: string,
    response: IdempotentResponse,
  ): Promise<void> {
    await this.repo.complete(userId, key, claimId, response);
  }

  /** The mutation was refused: forget the attempt, a later request with the key runs again. */
  async release(userId: string, key: string, claimId: string): Promise<void> {
    await this.repo.deletePending(userId, key, claimId);
  }

  /** No timer of its own – old records are deleted at most once an hour, on the way. */
  private cleanUpOccasionally() {
    const now = this.now().getTime();
    if (now - this.lastCleanupAt < CLEANUP_INTERVAL_MS) return;
    this.lastCleanupAt = now;
    void this.repo
      .deleteOlderThan(new Date(now - IDEMPOTENCY_RETENTION_MS))
      .catch((err) => console.error("[Idempotency] Cleanup failed:", err));
  }
}
