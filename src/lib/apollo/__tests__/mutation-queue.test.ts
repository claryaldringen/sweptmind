import { beforeEach, describe, expect, it, vi } from "vitest";

const idb = vi.hoisted(() => ({
  fake: null as unknown as ReturnType<typeof import("./idb-fake").createIdbFake>,
}));

vi.mock("idb-keyval", () => ({
  get: (key: string) => idb.fake.get(key),
  set: (key: string, value: unknown) => idb.fake.set(key, value),
  del: (key: string) => idb.fake.del(key),
  update: (key: string, updater: (old: unknown) => unknown) => idb.fake.update(key, updater),
}));

import { createIdbFake } from "./idb-fake";
import { MutationQueue, QUEUE_KEY } from "../mutation-queue";

const input = (name: string) => ({
  operationName: name,
  documentStr: `mutation ${name}`,
  variables: {},
});

describe("MutationQueue", () => {
  beforeEach(() => {
    idb.fake = createIdbFake();
  });

  it("keeps every mutation when several are enqueued without awaiting", async () => {
    const queue = new MutationQueue();
    await Promise.all([
      queue.enqueue(input("A")),
      queue.enqueue(input("B")),
      queue.enqueue(input("C")),
    ]);

    expect((await queue.getAll()).map((m) => m.operationName)).toEqual(["A", "B", "C"]);
  });

  it("does not lose a mutation enqueued from another instance (another tab)", async () => {
    const tabA = new MutationQueue();
    const tabB = new MutationQueue();
    await Promise.all([tabA.enqueue(input("A")), tabB.enqueue(input("B"))]);

    expect(await tabA.count()).toBe(2);
  });

  it("removes only the given mutation, even while another is being added", async () => {
    const queue = new MutationQueue();
    const first = await queue.enqueue(input("A"));
    await Promise.all([queue.remove(first.id), queue.enqueue(input("B"))]);

    expect((await queue.getAll()).map((m) => m.operationName)).toEqual(["B"]);
  });

  it("keeps working after a failed write", async () => {
    const queue = new MutationQueue();
    const update = idb.fake.update;
    idb.fake.update = vi.fn().mockRejectedValueOnce(new Error("quota"));
    await expect(queue.enqueue(input("A"))).rejects.toThrow("quota");
    idb.fake.update = update;

    await queue.enqueue(input("B"));
    expect((await queue.getAll()).map((m) => m.operationName)).toEqual(["B"]);
  });

  it("clear empties the queue", async () => {
    const queue = new MutationQueue();
    await queue.enqueue(input("A"));
    await queue.clear();

    expect(await queue.count()).toBe(0);
    expect(idb.fake.data.get(QUEUE_KEY)).toEqual([]);
  });

  it("stores the idempotency key of the mutation, or makes one for the entry", async () => {
    const queue = new MutationQueue();
    const keyed = await queue.enqueue({ ...input("A"), idempotencyKey: "key-a" });
    const plain = await queue.enqueue(input("B"));

    const stored = await new MutationQueue().getAll();
    expect(stored.map((m) => m.idempotencyKey)).toEqual(["key-a", plain.id]);
    expect(keyed.idempotencyKey).toBe("key-a");
  });
});
