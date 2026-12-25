import type { ApolloClient, DocumentNode } from "@apollo/client";
import { gql } from "@apollo/client";
import { classifySyncError } from "./errors";
import { idempotencyContext } from "./idempotency";
import { MutationQueue } from "./mutation-queue";

export type SyncState = "idle" | "syncing" | "error";

export interface SyncSnapshot {
  /**
   * "syncing" from the moment queued mutations can be sent (online) until the queue is
   * empty and the replay – including its final refetch – has finished. That covers the
   * wait before the replay starts, so the UI never shows "all done" over a full queue.
   */
  state: SyncState;
  /** Mutations waiting to be sent */
  pendingCount: number;
  /** Mutations the server refused during replay – dropped, the user should be told */
  failedCount: number;
}

type Listener = (snapshot: SyncSnapshot) => void;

/** Context flag on replayed mutations so the offline link lets them through */
export const REPLAY_CONTEXT_KEY = "offlineReplay";

/** One tab replays at a time; the others leave the queue to it */
const REPLAY_LOCK = "sweptmind-mutation-replay";

const REPLAY_DEBOUNCE_MS = 2000;
const STARTUP_REPLAY_DELAY_MS = 0;
const RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000, 120_000];

type ReplayClient = Pick<ApolloClient, "mutate" | "refetchQueries"> & {
  cache: { gc: () => unknown };
};

interface LockManagerLike {
  request(
    name: string,
    options: { ifAvailable: boolean },
    callback: (lock: unknown | null) => Promise<void>,
  ): Promise<unknown>;
}

export interface SyncManagerOptions {
  queue?: MutationQueue;
  isOnline?: () => boolean;
  /** Web Locks manager; `null` = replay without cross-tab locking */
  locks?: LockManagerLike | null;
}

function defaultIsOnline(): boolean {
  return typeof navigator !== "undefined" && "onLine" in navigator ? navigator.onLine : true;
}

function defaultLocks(): LockManagerLike | null {
  if (typeof navigator === "undefined" || !("locks" in navigator)) return null;
  return navigator.locks as unknown as LockManagerLike;
}

export class SyncManager {
  private queue: MutationQueue;
  private isOnline: () => boolean;
  private locks: LockManagerLike | null | undefined;
  private client: ReplayClient | null = null;
  private state: SyncState = "idle";
  private pending = 0;
  private failed = 0;
  private listeners = new Set<Listener>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private replaying = false;
  /** A replay was asked for while another one was running */
  private replayRequested = false;
  private retryAttempt = 0;
  private listening = false;
  /** Bumped by clear() so a replay in flight stops touching the queue */
  private generation = 0;

  constructor(options: SyncManagerOptions = {}) {
    this.queue = options.queue ?? new MutationQueue();
    this.isOnline = options.isOnline ?? defaultIsOnline;
    this.locks = options.locks;
  }

  attach(client: ReplayClient) {
    this.client = client;

    if (typeof window === "undefined" || this.listening) return;
    this.listening = true;

    window.addEventListener("online", () => this.handleOnline());
    window.addEventListener("offline", () => this.notify());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.pending > 0) this.scheduleReplay();
    });

    // Mutations queued before the app was closed: replay them now, not on the next `online` event
    void this.start();
  }

  /** The connection is back: a fresh round of attempts, shown as syncing right away. */
  handleOnline() {
    this.retryAttempt = 0;
    if (this.state === "error") this.state = "idle";
    this.scheduleReplay();
    this.notify();
  }

  /** Loads the persisted queue size and replays whatever is waiting. */
  async start(): Promise<void> {
    await this.refreshPending();
    if (this.pending > 0) this.scheduleReplay(STARTUP_REPLAY_DELAY_MS);
  }

  get online() {
    return this.isOnline();
  }

  /**
   * Should a new mutation go to the queue instead of the network?
   * Also true while older mutations are still waiting, so they are not overtaken.
   */
  shouldQueue(): boolean {
    return !this.online || this.pending > 0;
  }

  getSnapshot(): SyncSnapshot {
    // Online with a non-empty queue means a replay is on its way (debounce, retry, another
    // tab) – for the user that already is syncing
    const waiting = this.state === "idle" && this.pending > 0 && this.online;
    return {
      state: waiting ? "syncing" : this.state,
      pendingCount: this.pending,
      failedCount: this.failed,
    };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const snapshot = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snapshot));
  }

  private setState(s: SyncState) {
    this.state = s;
    this.notify();
  }

  private async refreshPending() {
    const generation = this.generation;
    try {
      const count = await this.queue.count();
      if (generation !== this.generation) return;
      this.pending = count;
    } catch {
      // IndexedDB unavailable – keep the in-memory count
    }
    this.notify();
  }

  async enqueue(
    operationName: string,
    documentStr: string,
    variables: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<void> {
    // Counted synchronously so that the next mutation queues behind this one
    this.pending++;
    this.notify();

    try {
      await this.queue.enqueue({ operationName, variables, documentStr, idempotencyKey });
    } catch (err) {
      console.error(`[SyncManager] Could not queue ${operationName}:`, err);
      this.pending = Math.max(0, this.pending - 1);
      this.failed++;
      this.notify();
      return;
    }

    if (this.online) this.scheduleReplay();
  }

  /** The user has seen the "could not be synced" notice. */
  dismissFailures() {
    if (this.failed === 0) return;
    this.failed = 0;
    this.notify();
  }

  /** Drops the queue and all pending work – on sign-out. */
  async clear(): Promise<void> {
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.retryAttempt = 0;
    this.replayRequested = false;
    this.pending = 0;
    this.failed = 0;
    this.state = "idle";
    try {
      await this.queue.clear();
    } finally {
      this.notify();
    }
  }

  scheduleReplay(delayMs = REPLAY_DEBOUNCE_MS) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.replay();
    }, delayMs);
  }

  private scheduleRetry() {
    const delay = RETRY_DELAYS_MS[Math.min(this.retryAttempt, RETRY_DELAYS_MS.length - 1)];
    this.retryAttempt++;
    this.scheduleReplay(delay);
  }

  async replay(): Promise<void> {
    if (!this.client || !this.online) return;
    if (this.replaying) {
      // The running replay may already be past its last look at the queue
      this.replayRequested = true;
      return;
    }
    this.replaying = true;
    try {
      const locks = this.locks === undefined ? defaultLocks() : this.locks;
      if (!locks) {
        await this.drain();
        return;
      }
      await locks.request(REPLAY_LOCK, { ifAvailable: true }, async (lock) => {
        if (lock) {
          await this.drain();
          return;
        }
        // Another tab is replaying the same queue – check later whether it finished
        await this.refreshPending();
        if (this.pending > 0) this.scheduleRetry();
      });
    } finally {
      this.replaying = false;
      if (this.replayRequested) {
        this.replayRequested = false;
        // Something was queued too late for this run and nothing else is scheduled for it
        if (this.pending > 0 && !this.timer && this.state !== "error") this.scheduleReplay(0);
      }
    }
  }

  private async drain() {
    const client = this.client;
    if (!client) return;
    const generation = this.generation;
    const cleared = () => generation !== this.generation;

    let processed = 0;
    let stopped = false;

    for (;;) {
      const [next] = await this.queue.getAll();
      if (cleared()) return;
      if (!next) break;
      if (this.state !== "syncing") this.setState("syncing");

      let refused = false;
      try {
        let document: DocumentNode;
        try {
          document = gql(next.documentStr);
        } catch {
          throw new Error(`Stored mutation ${next.operationName} cannot be parsed`);
        }
        await client.mutate({
          mutation: document,
          variables: next.variables,
          // Same key on every attempt (the entry id for entries queued before keys existed)
          context: {
            [REPLAY_CONTEXT_KEY]: true,
            ...idempotencyContext(next.idempotencyKey ?? next.id),
          },
        });
      } catch (err) {
        if (cleared()) return;
        if (classifySyncError(err) !== "application") {
          // Not reached or signed out: the rest would fail the same way. Keep the queue for later.
          console.warn(`[SyncManager] Replay of ${next.operationName} postponed:`, err);
          stopped = true;
          break;
        }
        // The server refused this one (e.g. the task was deleted elsewhere) – drop it and go on
        console.error(`[SyncManager] Dropping ${next.operationName}:`, err);
        refused = true;
      }

      if (cleared()) return;
      await this.queue.remove(next.id);
      if (cleared()) return;
      processed++;
      if (refused) this.failed++;
      await this.refreshPending();
    }

    // One refetch for the whole batch: pulls server state over the optimistic results
    if (processed > 0) {
      try {
        await client.refetchQueries({ include: "active" });
        client.cache.gc();
      } catch {
        // Non-critical
      }
      if (cleared()) return;
    }

    await this.refreshPending();

    if (stopped) {
      this.setState("error");
      this.scheduleRetry();
    } else {
      this.retryAttempt = 0;
      this.setState("idle");
    }
  }

  async getPendingCount(): Promise<number> {
    return this.queue.count();
  }
}

// Singleton
export const syncManager = new SyncManager();
