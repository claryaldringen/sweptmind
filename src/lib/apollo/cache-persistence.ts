import { ApolloLink, Observable } from "@apollo/client";
import type { InMemoryCache, NormalizedCacheObject } from "@apollo/client";
import { CachePersistor, LocalForageWrapper } from "apollo3-cache-persist";
import { del, get, set } from "idb-keyval";

/**
 * Key of the persisted cache – the signed-in user's data for offline use.
 * It lives in IndexedDB; the same key in localStorage is the old location,
 * migrated and removed on the first start.
 */
export const CACHE_KEY = "apollo-cache-persist";

const RESTORE_TIMEOUT_MS = 3000;
const PERSIST_DEBOUNCE_MS = 1000;

export interface CacheStore {
  getItem(key: string): Promise<unknown>;
  setItem(key: string, value: unknown): Promise<unknown>;
  removeItem(key: string): Promise<void>;
}

/** idb-keyval behind the localForage-shaped interface the persist library wraps */
export const idbCacheStore: CacheStore = {
  getItem: async (key) => (await get(key)) ?? null,
  setItem: async (key, value) => {
    try {
      await set(key, value);
    } catch (err) {
      // Quota or a blocked database: the app works, it just starts cold next time
      console.warn("[Apollo] Cache could not be persisted:", err);
    }
    return value;
  },
  removeItem: (key) => del(key),
};

type LegacyStorage = Pick<Storage, "getItem" | "removeItem">;

function browserLocalStorage(): LegacyStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function isCacheObject(value: unknown): value is NormalizedCacheObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads the persisted cache. A cache left in localStorage by an older version
 * is moved to IndexedDB (unless IndexedDB already has a newer one) and removed.
 */
export async function loadPersistedCache(
  store: CacheStore,
  legacy: LegacyStorage | null,
): Promise<NormalizedCacheObject | null> {
  let data: unknown = null;
  try {
    data = await store.getItem(CACHE_KEY);
  } catch {
    // IndexedDB unavailable (private mode…) – start empty
  }
  // Older builds of this code stored a JSON string
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      data = null;
    }
  }

  if (legacy) {
    try {
      const raw = legacy.getItem(CACHE_KEY);
      if (raw !== null) {
        if (!isCacheObject(data)) {
          try {
            const parsed: unknown = JSON.parse(raw);
            if (isCacheObject(parsed)) {
              data = parsed;
              await store.setItem(CACHE_KEY, parsed).catch(() => {});
            }
          } catch {
            /* corrupted – discard */
          }
        }
        legacy.removeItem(CACHE_KEY);
      }
    } catch {
      // localStorage blocked – nothing to migrate
    }
  }

  return isCacheObject(data) ? data : null;
}

/**
 * Drops what the restored cache no longer needs: pages of completed tasks
 * (always loaded from the network, never read back) and every entity that is
 * then unreachable – tasks that have left the active set since.
 */
export function pruneCache(cache: InMemoryCache) {
  cache.evict({ id: "ROOT_QUERY", fieldName: "completedTasks" });
  cache.gc();
}

export interface CachePersistence {
  /** Resolves once the persisted cache is in memory (or there is none) */
  ready: Promise<void>;
  /** Writes the cache out now – before the page goes away */
  flush(): Promise<void>;
  /** Deletes the stored copy; later cache writes are persisted again */
  drop(): Promise<void>;
  /** Stops persisting for the rest of this page's life and deletes the stored copy */
  purge(): Promise<void>;
}

interface PersistenceOptions {
  store?: CacheStore;
  legacy?: LegacyStorage | null;
  restoreTimeoutMs?: number;
}

export function createCachePersistence(
  cache: InMemoryCache,
  options: PersistenceOptions = {},
): CachePersistence {
  const store = options.store ?? idbCacheStore;
  const legacy = options.legacy === undefined ? browserLocalStorage() : options.legacy;
  const timeoutMs = options.restoreTimeoutMs ?? RESTORE_TIMEOUT_MS;

  let persistor: CachePersistor<NormalizedCacheObject> | null = null;
  let stopped = false;
  let settled = false;

  const startPersisting = () => {
    if (stopped || persistor) return;
    // serialize: false – IndexedDB stores the object by structured clone, so the
    // main thread never stringifies the whole cache and there is no 5 MB quota
    const persistOptions = {
      cache,
      storage: new LocalForageWrapper(store as never),
      key: CACHE_KEY,
      serialize: false,
      maxSize: false,
      trigger: "write",
      debounce: PERSIST_DEBOUNCE_MS,
    };
    persistor = new CachePersistor<NormalizedCacheObject>(persistOptions as never);
  };

  const restore = loadPersistedCache(store, legacy).then((data) => {
    // Too late (timed out) or something else already filled the cache: keep what is there
    if (settled || stopped || !data) return;
    if (Object.keys(cache.extract()).length > 0) return;
    cache.restore(data);
    pruneCache(cache);
  });

  const ready = new Promise<void>((resolve) => {
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      startPersisting();
      resolve();
    };
    // A stuck IndexedDB must not keep the app from loading
    const timer = setTimeout(finish, timeoutMs);
    restore.then(finish, finish);
  });

  const removeStored = async () => {
    await store.removeItem(CACHE_KEY).catch(() => {});
    try {
      legacy?.removeItem(CACHE_KEY);
    } catch {
      // Storage unavailable — nothing persisted there
    }
  };

  return {
    ready,
    drop: removeStored,
    async flush() {
      if (stopped || !persistor) return;
      await persistor.persist().catch(() => {});
    },
    async purge() {
      stopped = true;
      if (persistor) {
        persistor.pause();
        persistor.remove();
      }
      await removeStored();
    },
  };
}

/**
 * Holds every request until the persisted cache is restored, so a network
 * result can never be overwritten by the older restored snapshot.
 */
export function createGateLink(ready: Promise<void>): ApolloLink {
  let open = false;
  void ready.then(() => {
    open = true;
  });
  return new ApolloLink((operation, forward) => {
    if (open) return forward(operation);
    return new Observable((observer) => {
      let subscription: { unsubscribe(): void } | null = null;
      let cancelled = false;
      void ready.then(() => {
        if (!cancelled) subscription = forward(operation).subscribe(observer);
      });
      return () => {
        cancelled = true;
        subscription?.unsubscribe();
      };
    });
  });
}
