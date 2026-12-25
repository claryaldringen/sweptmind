import type { CachePersistence } from "./cache-persistence";
import { CACHE_KEY, idbCacheStore } from "./cache-persistence";
import { syncManager } from "./sync-manager";

interface ClearableClient {
  clearStore(): Promise<unknown>;
}

interface Registration {
  client: ClearableClient;
  persistence: CachePersistence | null;
}

let registration: Registration | null = null;

/** Called by makeClient so the cleanup can reach the browser's client and its persistence. */
export function registerClientData(next: Registration) {
  registration = next;
}

/** Service worker caches that hold no user data (the precached app shell) */
function isPrecache(name: string): boolean {
  return name.includes("precache");
}

/** Deletes the service worker's runtime caches – cached pages, RSC payloads, API responses. */
export async function clearServiceWorkerCaches(
  storage: Pick<CacheStorage, "keys" | "delete"> | undefined = typeof caches === "undefined"
    ? undefined
    : caches,
): Promise<void> {
  if (!storage) return;
  const names = await storage.keys();
  await Promise.all(names.filter((name) => !isPrecache(name)).map((name) => storage.delete(name)));
}

async function attempt(step: () => unknown): Promise<void> {
  try {
    await step();
  } catch (err) {
    console.error("[clearClientData]", err);
  }
}

/**
 * Removes the signed-in user's data from this device: the offline mutation
 * queue, the Apollo store, its persisted copy (IndexedDB + the old localStorage
 * entry) and the service worker's page caches.
 *
 * Call it before `signOut()` and await it. It never rejects – a step that fails
 * is logged and the rest still runs. Persistence stays off until the page
 * reloads, so nothing fetched in between is written back; sign-out should
 * therefore end in a full navigation (`signOut({ callbackUrl })` does).
 */
export async function clearClientData(): Promise<void> {
  const current = registration;

  // Queue first: nothing of the old user may be replayed under the next session
  await attempt(() => syncManager.clear());
  // Stop persisting before the store is emptied, then drop the stored copy
  if (current?.persistence) {
    const { persistence } = current;
    await attempt(() => persistence.purge());
  } else {
    // No client on this page (yet): delete the stored copies directly
    await attempt(() => idbCacheStore.removeItem(CACHE_KEY));
    await attempt(() => localStorage.removeItem(CACHE_KEY));
  }
  await attempt(() => current?.client.clearStore());
  await attempt(() => clearServiceWorkerCaches());
}
