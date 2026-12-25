import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const idb = vi.hoisted(() => ({
  fake: null as unknown as ReturnType<typeof import("./idb-fake").createIdbFake>,
}));

vi.mock("idb-keyval", () => ({
  get: (key: string) => idb.fake.get(key),
  set: (key: string, value: unknown) => idb.fake.set(key, value),
  del: (key: string) => idb.fake.del(key),
  update: (key: string, updater: (old: unknown) => unknown) => idb.fake.update(key, updater),
}));

import { CombinedGraphQLErrors, registerLinkError } from "@apollo/client/errors";
import { createIdbFake } from "./idb-fake";
import { MutationQueue } from "../mutation-queue";
import { REPLAY_CONTEXT_KEY, SyncManager } from "../sync-manager";

const DOC = (name: string) => `mutation ${name}($id: String!) { ${name}(id: $id) { id } }`;

function networkError() {
  const error = new TypeError("Failed to fetch");
  registerLinkError(error);
  return error;
}

const applicationError = (message = "Task not found") =>
  new CombinedGraphQLErrors({ errors: [{ message }] });

function createClient() {
  return {
    mutate: vi.fn().mockResolvedValue({ data: {} }),
    refetchQueries: vi.fn().mockResolvedValue([]),
    cache: { gc: vi.fn() },
  };
}

type Client = ReturnType<typeof createClient>;

function replayedNames(client: Client): string[] {
  return client.mutate.mock.calls.map(
    ([options]) => options.mutation.definitions[0].name.value as string,
  );
}

describe("SyncManager", () => {
  let online: boolean;
  let client: Client;
  let manager: SyncManager;
  const managers: SyncManager[] = [];

  function createManager(options: ConstructorParameters<typeof SyncManager>[0] = {}) {
    const created = new SyncManager({ isOnline: () => online, locks: null, ...options });
    managers.push(created);
    return created;
  }

  async function queueOffline(target: SyncManager, ...names: string[]) {
    online = false;
    await Promise.all(names.map((name) => target.enqueue(name, DOC(name), { id: name })));
    online = true;
  }

  beforeEach(() => {
    idb.fake = createIdbFake();
    online = true;
    client = createClient();
    manager = createManager();
    manager.attach(client as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(async () => {
    // Cancels retry timers
    await Promise.all(managers.splice(0).map((m) => m.clear()));
    vi.restoreAllMocks();
  });

  it("keeps all mutations enqueued in quick succession, in order", async () => {
    await queueOffline(manager, "a", "b", "c");

    expect(manager.getSnapshot().pendingCount).toBe(3);
    await manager.replay();
    expect(replayedNames(client)).toEqual(["a", "b", "c"]);
  });

  it("replays the queue with one refetch for the whole batch", async () => {
    await queueOffline(manager, "a", "b", "c");
    await manager.replay();

    expect(client.mutate).toHaveBeenCalledTimes(3);
    expect(client.refetchQueries).toHaveBeenCalledTimes(1);
    expect(client.refetchQueries).toHaveBeenCalledWith({ include: "active" });
    expect(client.cache.gc).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot()).toEqual({ state: "idle", pendingCount: 0, failedCount: 0 });
  });

  it("marks replayed mutations so the offline link does not queue them again", async () => {
    await queueOffline(manager, "a");
    await manager.replay();

    expect(client.mutate.mock.calls[0][0]).toMatchObject({
      variables: { id: "a" },
      context: { [REPLAY_CONTEXT_KEY]: true },
    });
  });

  it("does not refetch when there is nothing to replay", async () => {
    await manager.replay();

    expect(client.mutate).not.toHaveBeenCalled();
    expect(client.refetchQueries).not.toHaveBeenCalled();
  });

  it("drops a mutation the server refuses and continues with the rest", async () => {
    await queueOffline(manager, "a", "b", "c");
    client.mutate
      .mockResolvedValueOnce({ data: {} })
      .mockRejectedValueOnce(applicationError())
      .mockResolvedValueOnce({ data: {} });

    await manager.replay();

    expect(replayedNames(client)).toEqual(["a", "b", "c"]);
    expect(manager.getSnapshot()).toEqual({ state: "idle", pendingCount: 0, failedCount: 1 });
    expect(client.refetchQueries).toHaveBeenCalledTimes(1);

    manager.dismissFailures();
    expect(manager.getSnapshot().failedCount).toBe(0);
  });

  it("drops a stored mutation that cannot be parsed", async () => {
    online = false;
    await manager.enqueue("broken", "this is not graphql", {});
    await manager.enqueue("b", DOC("b"), { id: "b" });
    online = true;

    await manager.replay();

    expect(replayedNames(client)).toEqual(["b"]);
    expect(manager.getSnapshot()).toEqual({ state: "idle", pendingCount: 0, failedCount: 1 });
  });

  it("stops on a network failure, keeps the queue and finishes on the next replay", async () => {
    await queueOffline(manager, "a", "b", "c");
    client.mutate.mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(networkError());

    await manager.replay();

    expect(replayedNames(client)).toEqual(["a", "b"]);
    expect(manager.getSnapshot()).toEqual({ state: "error", pendingCount: 2, failedCount: 0 });

    await manager.replay();

    expect(replayedNames(client)).toEqual(["a", "b", "b", "c"]);
    expect(manager.getSnapshot()).toEqual({ state: "idle", pendingCount: 0, failedCount: 0 });
  });

  it("retries by itself after a network failure", async () => {
    await queueOffline(manager, "a");
    client.mutate.mockRejectedValueOnce(networkError());
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // idb-fake needs timers too – advance them while the replay runs
      const first = manager.replay();
      await vi.advanceTimersByTimeAsync(100);
      await first;
      expect(manager.getSnapshot().state).toBe("error");

      await vi.advanceTimersByTimeAsync(5_100);
      expect(client.mutate).toHaveBeenCalledTimes(2);
      expect(manager.getSnapshot()).toEqual({ state: "idle", pendingCount: 0, failedCount: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the queue when the session is gone", async () => {
    await queueOffline(manager, "a", "b");
    client.mutate.mockRejectedValueOnce(applicationError("Not authorized to resolve Mutation.a"));

    await manager.replay();

    expect(client.mutate).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot()).toEqual({ state: "error", pendingCount: 2, failedCount: 0 });
  });

  it("does not replay while offline", async () => {
    await queueOffline(manager, "a");
    online = false;

    await manager.replay();

    expect(client.mutate).not.toHaveBeenCalled();
  });

  it("replays on startup what an earlier session left in the queue", async () => {
    await new MutationQueue().enqueue({ operationName: "a", documentStr: DOC("a"), variables: {} });
    const restarted = createManager();
    const restartedClient = createClient();
    restarted.attach(restartedClient as never);

    await restarted.start();
    expect(restarted.getSnapshot().pendingCount).toBe(1);

    await vi.waitFor(() => expect(restarted.getSnapshot().state).toBe("idle"));
    await vi.waitFor(() => expect(restartedClient.mutate).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(restarted.getSnapshot().pendingCount).toBe(0));
  });

  it("sends each mutation once when replay is triggered twice", async () => {
    await queueOffline(manager, "a", "b");

    await Promise.all([manager.replay(), manager.replay()]);

    expect(replayedNames(client)).toEqual(["a", "b"]);
  });

  it("leaves the queue alone when another tab holds the replay lock", async () => {
    const locks = {
      request: vi.fn(
        async (_name: string, _options: unknown, callback: (lock: unknown) => Promise<void>) =>
          callback(null),
      ),
    };
    const other = createManager({ locks });
    other.attach(client as never);
    await queueOffline(other, "a");

    await other.replay();

    expect(locks.request).toHaveBeenCalledWith(
      "sweptmind-mutation-replay",
      { ifAvailable: true },
      expect.any(Function),
    );
    expect(client.mutate).not.toHaveBeenCalled();
    expect(other.getSnapshot().pendingCount).toBe(1);
  });

  it("replays under the lock when it is free", async () => {
    const locks = {
      request: vi.fn(
        async (_name: string, _options: unknown, callback: (lock: unknown) => Promise<void>) =>
          callback({}),
      ),
    };
    const other = createManager({ locks });
    other.attach(client as never);
    await queueOffline(other, "a");

    await other.replay();

    expect(replayedNames(client)).toEqual(["a"]);
  });

  it("queues new mutations behind pending ones even when online", async () => {
    expect(manager.shouldQueue()).toBe(false);
    await queueOffline(manager, "a");

    expect(manager.online).toBe(true);
    expect(manager.shouldQueue()).toBe(true);

    await manager.replay();
    expect(manager.shouldQueue()).toBe(false);
  });

  it("clear drops the queue and stops a replay in progress", async () => {
    await queueOffline(manager, "a", "b");
    let release: () => void = () => {};
    client.mutate.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve({ data: {} }))),
    );

    const replay = manager.replay();
    await vi.waitFor(() => expect(client.mutate).toHaveBeenCalledTimes(1));
    await manager.clear();
    release();
    await replay;

    expect(client.mutate).toHaveBeenCalledTimes(1);
    expect(client.refetchQueries).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toEqual({ state: "idle", pendingCount: 0, failedCount: 0 });
    expect(await manager.getPendingCount()).toBe(0);
  });

  it("notifies subscribers about the pending count", async () => {
    const listener = vi.fn();
    manager.subscribe(listener);

    await queueOffline(manager, "a");

    expect(listener).toHaveBeenLastCalledWith({ state: "idle", pendingCount: 1, failedCount: 0 });
  });

  describe("state shown to the user", () => {
    it("is syncing from the moment the connection is back until the replay has finished", async () => {
      await queueOffline(manager, "a", "b");
      let finishRefetch: () => void = () => {};
      client.refetchQueries.mockImplementationOnce(
        () => new Promise((resolve) => (finishRefetch = () => resolve([]))),
      );
      const seen: Array<{ state: string; pendingCount: number }> = [];
      manager.subscribe(({ state, pendingCount }) => seen.push({ state, pendingCount }));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        manager.handleOnline();

        // The replay waits out its debounce, but the user already sees the sync
        expect(seen).toEqual([{ state: "syncing", pendingCount: 2 }]);
        expect(client.mutate).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1_900);
        expect(client.mutate).not.toHaveBeenCalled();
        expect(manager.getSnapshot().state).toBe("syncing");

        // Queue sent, the final refetch still runs
        await vi.advanceTimersByTimeAsync(300);
        expect(replayedNames(client)).toEqual(["a", "b"]);
        expect(client.refetchQueries).toHaveBeenCalledTimes(1);
        expect(manager.getSnapshot()).toEqual({
          state: "syncing",
          pendingCount: 0,
          failedCount: 0,
        });

        finishRefetch();
        await vi.advanceTimersByTimeAsync(100);
        expect(manager.getSnapshot()).toEqual({ state: "idle", pendingCount: 0, failedCount: 0 });
        expect(seen.slice(0, -1).every((snapshot) => snapshot.state === "syncing")).toBe(true);
        expect(seen.at(-1)).toEqual({ state: "idle", pendingCount: 0 });
      } finally {
        vi.useRealTimers();
      }
    });

    it("is idle while offline – the queue waits, nothing is being sent", async () => {
      await queueOffline(manager, "a");
      online = false;

      expect(manager.getSnapshot()).toEqual({ state: "idle", pendingCount: 1, failedCount: 0 });
    });

    it("starts a fresh attempt instead of showing the old failure when the connection is back", async () => {
      await queueOffline(manager, "a");
      client.mutate.mockRejectedValueOnce(networkError());
      await manager.replay();
      expect(manager.getSnapshot().state).toBe("error");

      manager.handleOnline();

      expect(manager.getSnapshot()).toEqual({ state: "syncing", pendingCount: 1, failedCount: 0 });
    });

    it("stays syncing and sends a mutation queued while the previous replay was finishing", async () => {
      await queueOffline(manager, "a");
      let finishRefetch: () => void = () => {};
      client.refetchQueries.mockImplementationOnce(
        () => new Promise((resolve) => (finishRefetch = () => resolve([]))),
      );
      const seen: Array<{ state: string; pendingCount: number }> = [];
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const first = manager.replay();
        await vi.advanceTimersByTimeAsync(100);
        expect(client.refetchQueries).toHaveBeenCalledTimes(1);
        manager.subscribe(({ state, pendingCount }) => seen.push({ state, pendingCount }));

        // Queued after the replay's last look at the queue; its own replay timer fires
        // while the first replay still runs
        const queued = manager.enqueue("b", DOC("b"), { id: "b" });
        await vi.advanceTimersByTimeAsync(2_100);
        await queued;
        expect(replayedNames(client)).toEqual(["a"]);

        finishRefetch();
        await vi.advanceTimersByTimeAsync(100);
        await first;
        await vi.advanceTimersByTimeAsync(100);

        expect(replayedNames(client)).toEqual(["a", "b"]);
        expect(manager.getSnapshot()).toEqual({ state: "idle", pendingCount: 0, failedCount: 0 });
        expect(seen.filter((s) => s.state === "idle" && s.pendingCount > 0)).toEqual([]);
        expect(seen.slice(0, -1).every((snapshot) => snapshot.state === "syncing")).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("idempotency key", () => {
    const sentKeys = () =>
      client.mutate.mock.calls.map(([options]) => options.context.headers["x-idempotency-key"]);

    it("replays a mutation with the key it was first sent with", async () => {
      online = false;
      await manager.enqueue("a", DOC("a"), { id: "a" }, "key-of-the-first-attempt");
      online = true;

      await manager.replay();

      expect(sentKeys()).toEqual(["key-of-the-first-attempt"]);
      expect(client.mutate.mock.calls[0][0].context[REPLAY_CONTEXT_KEY]).toBe(true);
    });

    it("uses the same key again when the replay itself does not get an answer", async () => {
      await queueOffline(manager, "a");
      client.mutate.mockRejectedValueOnce(networkError());

      await manager.replay();
      await manager.replay();

      const keys = sentKeys();
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBeTruthy();
      expect(keys[1]).toBe(keys[0]);
    });

    it("keeps the key across an app restart", async () => {
      await queueOffline(manager, "a");
      client.mutate.mockRejectedValueOnce(networkError());
      await manager.replay();

      // The app was killed before the answer arrived: a new manager reads the same queue
      const restarted = createManager();
      restarted.attach(client as never);
      await restarted.replay();

      const keys = sentKeys();
      expect(keys).toHaveLength(2);
      expect(keys[1]).toBe(keys[0]);
    });

    it("falls back to the entry id for mutations queued before keys existed", async () => {
      idb.fake.set("sweptmind-mutation-queue", [
        {
          id: "legacy-entry-id",
          operationName: "a",
          variables: {},
          documentStr: DOC("a"),
          timestamp: 1,
        },
      ]);

      await manager.replay();

      expect(sentKeys()).toEqual(["legacy-entry-id"]);
    });

    it("keeps a mutation whose first attempt is still running on the server", async () => {
      await queueOffline(manager, "a");
      client.mutate.mockRejectedValueOnce(
        new CombinedGraphQLErrors({
          errors: [{ message: "busy", extensions: { code: "IDEMPOTENCY_IN_PROGRESS" } }],
        }),
      );

      await manager.replay();

      expect(manager.getSnapshot()).toMatchObject({ pendingCount: 1, failedCount: 0 });
    });
  });
});
