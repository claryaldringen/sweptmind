import { get, set, update } from "idb-keyval";

export const QUEUE_KEY = "sweptmind-mutation-queue";

export interface QueuedMutation {
  id: string;
  operationName: string;
  variables: Record<string, unknown>;
  documentStr: string;
  timestamp: number;
  /**
   * Sent with every attempt so the server executes the mutation once. Created when the
   * mutation is first issued; entries queued by an older version do not have it.
   */
  idempotencyKey?: string;
}

interface EnqueueInput {
  operationName: string;
  variables: Record<string, unknown>;
  documentStr: string;
  idempotencyKey?: string;
}

/**
 * Offline mutation queue in IndexedDB.
 *
 * Every change is a single atomic read-modify-write (`update` runs in one
 * IndexedDB transaction, so other tabs cannot interleave), and changes made in
 * this tab are chained so they land in the order they were requested.
 */
export class MutationQueue {
  private tail: Promise<unknown> = Promise.resolve();

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    this.tail = run.catch(() => {});
    return run;
  }

  private mutate(change: (queue: QueuedMutation[]) => QueuedMutation[]): Promise<void> {
    return this.serialize(() =>
      update<QueuedMutation[]>(QUEUE_KEY, (queue) => change(queue ?? [])),
    );
  }

  async enqueue(input: EnqueueInput): Promise<QueuedMutation> {
    const id = crypto.randomUUID();
    const entry: QueuedMutation = {
      id,
      ...input,
      idempotencyKey: input.idempotencyKey ?? id,
      timestamp: Date.now(),
    };
    await this.mutate((queue) => [...queue, entry]);
    return entry;
  }

  async remove(id: string): Promise<void> {
    await this.mutate((queue) => queue.filter((m) => m.id !== id));
  }

  async getAll(): Promise<QueuedMutation[]> {
    return (await get<QueuedMutation[]>(QUEUE_KEY)) ?? [];
  }

  async count(): Promise<number> {
    return (await this.getAll()).length;
  }

  async clear(): Promise<void> {
    await this.serialize(() => set(QUEUE_KEY, []));
  }
}
