/**
 * Navigation caching for the service worker (src/app/sw.ts), kept free of
 * worker globals so it can be unit-tested.
 */

export const PAGES_CACHE = "pages";
/** Oldest entries beyond this are deleted */
export const MAX_CACHED_PAGES = 30;
/** After this long without a response the cached page is served instead */
export const NAVIGATION_TIMEOUT_MS = 4000;

type PageCache = Pick<Cache, "match" | "put" | "keys" | "delete">;

/**
 * Cache key of a page: the URL without `?task=<id>`. The task detail panel is
 * client-side state, the HTML is the same – one entry per page, not per task.
 */
export function pageCacheKey(url: string): string {
  const parsed = new URL(url);
  parsed.searchParams.delete("task");
  parsed.hash = "";
  return parsed.toString();
}

/**
 * Only a successful page of our own origin that was not redirected may be
 * cached – not error pages, and not `/login` stored under the URL of an app
 * page because the session had expired.
 */
export function isCacheablePage(response: Response, origin: string): boolean {
  if (!response.ok || response.redirected) return false;
  if (response.type !== "basic" && response.type !== "default") return false;
  if (response.url && new URL(response.url).origin !== origin) return false;
  return true;
}

/** Deletes the oldest entries (the Cache API lists keys in insertion order). */
export async function trimCache(
  cache: Pick<Cache, "keys" | "delete">,
  maxEntries: number,
): Promise<void> {
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]);
  }
}

export async function putPage(
  cache: PageCache,
  key: string,
  response: Response,
  maxEntries = MAX_CACHED_PAGES,
): Promise<void> {
  await cache.put(key, response);
  await trimCache(cache, maxEntries);
}

export interface NavigationDeps {
  fetch: (request: Request) => Promise<Response>;
  openCache: () => Promise<PageCache>;
  /** Last resort when neither network nor page cache has the page */
  fallback: (request: Request) => Promise<Response>;
  /** Extends the fetch event's lifetime (event.waitUntil) */
  waitUntil: (promise: Promise<unknown>) => void;
  origin: string;
  timeoutMs?: number;
  maxEntries?: number;
}

const TIMED_OUT = Symbol("timeout");

/**
 * Network first, but only for `timeoutMs`: on a connection that hangs, the
 * cached page is served and the network response – if it ever arrives – just
 * refreshes the cache for next time.
 */
export async function handleNavigation(request: Request, deps: NavigationDeps): Promise<Response> {
  const { origin, timeoutMs = NAVIGATION_TIMEOUT_MS, maxEntries = MAX_CACHED_PAGES } = deps;
  const key = pageCacheKey(request.url);

  const network = deps.fetch(request).then((response) => {
    if (isCacheablePage(response, origin)) {
      const copy = response.clone();
      deps.waitUntil(
        deps
          .openCache()
          .then((cache) => putPage(cache, key, copy, maxEntries))
          .catch(() => {}),
      );
    }
    return response;
  });

  const cachedPage = async () => (await deps.openCache()).match(key);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
  });

  try {
    const first = await Promise.race([network, timeout]);
    if (first !== TIMED_OUT) return first;

    const cached = await cachedPage().catch(() => undefined);
    if (cached) {
      // Let the slow request finish in the background so it can update the cache
      deps.waitUntil(network.catch(() => {}));
      return cached;
    }
    // Nothing cached: a slow page is still better than the offline page
    return await network;
  } catch {
    const cached = await cachedPage().catch(() => undefined);
    return cached ?? deps.fallback(request);
  } finally {
    clearTimeout(timer);
  }
}

/** Stores the app shell routes so they open offline even before the first visit. */
export async function prewarmPages(
  routes: readonly string[],
  deps: Pick<NavigationDeps, "openCache" | "origin"> & {
    fetch: (url: string) => Promise<Response>;
  },
): Promise<void> {
  const cache = await deps.openCache();
  for (const route of routes) {
    try {
      const response = await deps.fetch(route);
      // Signed out, the route redirects to /login – that must not be stored as the route
      if (isCacheablePage(response, deps.origin)) {
        await cache.put(pageCacheKey(new URL(route, deps.origin).toString()), response);
      }
    } catch {
      // Skip — will be cached on first visit
    }
  }
}
