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

import { gql, InMemoryCache } from "@apollo/client";
import { createIdbFake } from "./idb-fake";
import { CACHE_KEY, createCachePersistence } from "../cache-persistence";
import {
  clearClientData,
  clearServiceWorkerCaches,
  registerClientData,
} from "../clear-client-data";
import { QUEUE_KEY } from "../mutation-queue";
import { syncManager } from "../sync-manager";

function createCacheStorage(names: string[]) {
  const existing = new Set(names);
  return {
    existing,
    keys: vi.fn(async () => [...existing]),
    delete: vi.fn(async (name: string) => existing.delete(name)),
  };
}

describe("clearServiceWorkerCaches", () => {
  it("deletes runtime caches and keeps the precached app shell", async () => {
    const storage = createCacheStorage([
      "pages",
      "pages-rsc",
      "apis",
      "serwist-precache-v2-https://sweptmind.com/",
    ]);

    await clearServiceWorkerCaches(storage);

    expect([...storage.existing]).toEqual(["serwist-precache-v2-https://sweptmind.com/"]);
  });

  it("does nothing where the Cache API is missing", async () => {
    await expect(clearServiceWorkerCaches(undefined)).resolves.toBeUndefined();
  });
});

describe("clearClientData", () => {
  const QUERY = gql`
    query GetTasks {
      activeTasks {
        id
        title
      }
    }
  `;

  beforeEach(() => {
    idb.fake = createIdbFake();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("clears the queue, the store, the persisted cache and the page caches", async () => {
    const storage = createCacheStorage(["pages", "serwist-precache-v2-x"]);
    vi.stubGlobal("caches", storage);
    const legacy = new Map([[CACHE_KEY, "{}"]]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => legacy.get(key) ?? null,
      removeItem: (key: string) => void legacy.delete(key),
    });

    const cache = new InMemoryCache();
    const persistence = createCachePersistence(cache);
    await persistence.ready;
    cache.writeQuery({
      query: QUERY,
      data: { activeTasks: [{ __typename: "Task", id: "1", title: "Private" }] },
    });
    await persistence.flush();
    expect(idb.fake.data.has(CACHE_KEY)).toBe(true);
    legacy.set(CACHE_KEY, "{}");

    const client = { clearStore: vi.fn(async () => cache.reset()) };
    registerClientData({ client, persistence });
    await syncManager.enqueue("UpdateTask", "mutation UpdateTask { x }", { id: "1" });
    expect(idb.fake.data.get(QUEUE_KEY)).toHaveLength(1);

    await clearClientData();

    expect(idb.fake.data.get(QUEUE_KEY)).toEqual([]);
    expect(syncManager.getSnapshot().pendingCount).toBe(0);
    expect(client.clearStore).toHaveBeenCalledTimes(1);
    expect(cache.extract()).toEqual({});
    expect(idb.fake.data.has(CACHE_KEY)).toBe(false);
    expect(legacy.has(CACHE_KEY)).toBe(false);
    expect([...storage.existing]).toEqual(["serwist-precache-v2-x"]);

    // Nothing fetched after the cleanup is written back
    cache.writeQuery({
      query: QUERY,
      data: { activeTasks: [{ __typename: "Task", id: "2", title: "Late" }] },
    });
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(idb.fake.data.has(CACHE_KEY)).toBe(false);
  });

  it("finishes the remaining steps when one fails and never rejects", async () => {
    const storage = createCacheStorage(["pages"]);
    vi.stubGlobal("caches", storage);
    const client = { clearStore: vi.fn().mockRejectedValue(new Error("store in flight")) };
    registerClientData({ client, persistence: null });
    idb.fake.data.set(CACHE_KEY, { ROOT_QUERY: {} });

    await expect(clearClientData()).resolves.toBeUndefined();

    expect(idb.fake.data.has(CACHE_KEY)).toBe(false);
    expect([...storage.existing]).toEqual([]);
  });
});
