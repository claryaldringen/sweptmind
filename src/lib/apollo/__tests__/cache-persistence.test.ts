import { afterEach, describe, expect, it, vi } from "vitest";
import { ApolloClient, ApolloLink, gql, InMemoryCache, Observable } from "@apollo/client";
import {
  CACHE_KEY,
  createCachePersistence,
  createGateLink,
  loadPersistedCache,
  pruneCache,
  type CacheStore,
} from "../cache-persistence";

const GET_TASKS = gql`
  query GetTasks {
    activeTasks {
      id
      title
    }
  }
`;

const COMPLETED = gql`
  query GetCompletedTasks($limit: Int!, $offset: Int) {
    completedTasks(limit: $limit, offset: $offset) {
      tasks {
        id
        title
      }
      hasMore
    }
  }
`;

function createStore(initial?: unknown): CacheStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  if (initial !== undefined) data.set(CACHE_KEY, initial);
  return {
    data,
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, structuredClone(value));
      return value;
    },
    removeItem: async (key) => {
      data.delete(key);
    },
  };
}

function createLegacy(value?: string) {
  const data = new Map<string, string>();
  if (value !== undefined) data.set(CACHE_KEY, value);
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => void data.delete(key),
  };
}

function snapshotWithTask(id: string, title: string) {
  const cache = new InMemoryCache();
  cache.writeQuery({
    query: GET_TASKS,
    data: { activeTasks: [{ __typename: "Task", id, title }] },
  });
  return cache.extract();
}

const readTitles = (cache: InMemoryCache) =>
  cache
    .readQuery<{ activeTasks: { title: string }[] }>({ query: GET_TASKS })
    ?.activeTasks.map((t) => t.title) ?? null;

describe("loadPersistedCache", () => {
  it("returns the IndexedDB copy", async () => {
    const snapshot = snapshotWithTask("1", "From IndexedDB");
    expect(await loadPersistedCache(createStore(snapshot), null)).toEqual(snapshot);
  });

  it("returns null when nothing is stored", async () => {
    expect(await loadPersistedCache(createStore(), createLegacy())).toBeNull();
  });

  it("migrates the old localStorage cache to IndexedDB and removes it", async () => {
    const snapshot = snapshotWithTask("1", "From localStorage");
    const store = createStore();
    const legacy = createLegacy(JSON.stringify(snapshot));

    expect(await loadPersistedCache(store, legacy)).toEqual(snapshot);
    expect(store.data.get(CACHE_KEY)).toEqual(snapshot);
    expect(legacy.data.has(CACHE_KEY)).toBe(false);
  });

  it("prefers IndexedDB over a stale localStorage entry, which it still removes", async () => {
    const fresh = snapshotWithTask("1", "Fresh");
    const legacy = createLegacy(JSON.stringify(snapshotWithTask("1", "Stale")));

    expect(await loadPersistedCache(createStore(fresh), legacy)).toEqual(fresh);
    expect(legacy.data.has(CACHE_KEY)).toBe(false);
  });

  it("discards a corrupted localStorage entry", async () => {
    const legacy = createLegacy("{not json");

    expect(await loadPersistedCache(createStore(), legacy)).toBeNull();
    expect(legacy.data.has(CACHE_KEY)).toBe(false);
  });

  it("survives a broken IndexedDB", async () => {
    const store = createStore();
    store.getItem = async () => {
      throw new Error("blocked");
    };
    expect(await loadPersistedCache(store, null)).toBeNull();
  });
});

describe("pruneCache", () => {
  it("drops completed pages and entities nothing points to any more", () => {
    const cache = new InMemoryCache();
    cache.writeQuery({
      query: GET_TASKS,
      data: { activeTasks: [{ __typename: "Task", id: "active", title: "Active" }] },
    });
    cache.writeQuery({
      query: COMPLETED,
      variables: { limit: 10, offset: 0 },
      data: {
        completedTasks: {
          __typename: "CompletedTasks",
          tasks: [{ __typename: "Task", id: "done", title: "Done" }],
          hasMore: false,
        },
      },
    });

    pruneCache(cache);

    const data = cache.extract();
    expect(Object.keys(data).sort()).toEqual(["ROOT_QUERY", "Task:active"]);
    expect(Object.keys(data.ROOT_QUERY!).some((k) => k.startsWith("completedTasks"))).toBe(false);
  });
});

describe("createCachePersistence", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("restores the persisted cache before it reports ready", async () => {
    const cache = new InMemoryCache();
    const persistence = createCachePersistence(cache, {
      store: createStore(snapshotWithTask("1", "Persisted")),
      legacy: null,
    });

    expect(readTitles(cache)).toBeNull();
    await persistence.ready;
    expect(readTitles(cache)).toEqual(["Persisted"]);
  });

  it("does not overwrite a cache that already has data", async () => {
    const cache = new InMemoryCache();
    cache.writeQuery({
      query: GET_TASKS,
      data: { activeTasks: [{ __typename: "Task", id: "1", title: "Fresh" }] },
    });
    const persistence = createCachePersistence(cache, {
      store: createStore(snapshotWithTask("1", "Persisted")),
      legacy: null,
    });

    await persistence.ready;
    expect(readTitles(cache)).toEqual(["Fresh"]);
  });

  it("persists cache writes to the store as an object, debounced", async () => {
    vi.useFakeTimers();
    const store = createStore();
    const cache = new InMemoryCache();
    const persistence = createCachePersistence(cache, { store, legacy: null });
    await persistence.ready;

    cache.writeQuery({
      query: GET_TASKS,
      data: { activeTasks: [{ __typename: "Task", id: "1", title: "Written" }] },
    });
    expect(store.data.has(CACHE_KEY)).toBe(false);

    await vi.advanceTimersByTimeAsync(1_100);
    expect(store.data.get(CACHE_KEY)).toEqual(cache.extract());
  });

  it("flush writes immediately", async () => {
    const store = createStore();
    const cache = new InMemoryCache();
    const persistence = createCachePersistence(cache, { store, legacy: null });
    await persistence.ready;
    cache.writeQuery({
      query: GET_TASKS,
      data: { activeTasks: [{ __typename: "Task", id: "1", title: "Written" }] },
    });

    await persistence.flush();
    expect(store.data.get(CACHE_KEY)).toEqual(cache.extract());
    await persistence.purge();
  });

  it("becomes ready after the timeout when the store hangs, and ignores the late data", async () => {
    vi.useFakeTimers();
    let release: (value: unknown) => void = () => {};
    const store = createStore();
    store.getItem = () => new Promise((resolve) => (release = resolve));
    const cache = new InMemoryCache();
    const persistence = createCachePersistence(cache, {
      store,
      legacy: null,
      restoreTimeoutMs: 500,
    });
    let ready = false;
    void persistence.ready.then(() => (ready = true));

    await vi.advanceTimersByTimeAsync(499);
    expect(ready).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(ready).toBe(true);

    release(snapshotWithTask("1", "Late"));
    await vi.advanceTimersByTimeAsync(10);
    expect(readTitles(cache)).toBeNull();
    await persistence.purge();
  });

  it("drop deletes the stored copy but keeps persisting later writes", async () => {
    const store = createStore(snapshotWithTask("1", "Persisted"));
    const cache = new InMemoryCache();
    const persistence = createCachePersistence(cache, { store, legacy: null });
    await persistence.ready;

    await persistence.drop();
    expect(store.data.has(CACHE_KEY)).toBe(false);

    cache.writeQuery({
      query: GET_TASKS,
      data: { activeTasks: [{ __typename: "Task", id: "2", title: "Next" }] },
    });
    await persistence.flush();
    expect(store.data.get(CACHE_KEY)).toEqual(cache.extract());
    await persistence.purge();
  });

  it("purge deletes the stored copy and stops persisting", async () => {
    vi.useFakeTimers();
    const store = createStore(snapshotWithTask("1", "Persisted"));
    const legacy = createLegacy();
    const cache = new InMemoryCache();
    const persistence = createCachePersistence(cache, { store, legacy });
    await persistence.ready;

    cache.writeQuery({
      query: GET_TASKS,
      data: { activeTasks: [{ __typename: "Task", id: "2", title: "Pending write" }] },
    });
    legacy.data.set(CACHE_KEY, "leftover");
    await persistence.purge();
    cache.writeQuery({
      query: GET_TASKS,
      data: { activeTasks: [{ __typename: "Task", id: "3", title: "After purge" }] },
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await persistence.flush();

    expect(store.data.has(CACHE_KEY)).toBe(false);
    expect(legacy.data.has(CACHE_KEY)).toBe(false);
  });
});

describe("gate link", () => {
  it("holds requests until the cache is ready", async () => {
    let open: () => void = () => {};
    const ready = new Promise<void>((resolve) => (open = resolve));
    const network = vi.fn(
      () =>
        new Observable<ApolloLink.Result>((observer) => {
          observer.next({ data: { activeTasks: [] } });
          observer.complete();
        }),
    );
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: createGateLink(ready).concat(new ApolloLink(network)),
    });

    const query = client.query({ query: GET_TASKS });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(network).not.toHaveBeenCalled();

    open();
    await expect(query).resolves.toMatchObject({ data: { activeTasks: [] } });
    expect(network).toHaveBeenCalledTimes(1);

    await client.query({ query: GET_TASKS, fetchPolicy: "network-only" });
    expect(network).toHaveBeenCalledTimes(2);
  });
});
