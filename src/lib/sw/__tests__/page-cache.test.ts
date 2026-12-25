import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleNavigation,
  isCacheablePage,
  pageCacheKey,
  prewarmPages,
  trimCache,
} from "../page-cache";

const ORIGIN = "https://sweptmind.com";

function createCache() {
  const entries = new Map<string, Response>();
  const keyOf = (key: RequestInfo | URL) => (key instanceof Request ? key.url : key.toString());
  return {
    entries,
    match: vi.fn(async (key: RequestInfo | URL) => entries.get(keyOf(key))?.clone()),
    put: vi.fn(async (key: RequestInfo | URL, response: Response) => {
      // Like the Cache API: a replaced entry moves to the end
      entries.delete(keyOf(key));
      entries.set(keyOf(key), response);
    }),
    keys: vi.fn(async () => [...entries.keys()].map((url) => new Request(url))),
    delete: vi.fn(async (key: RequestInfo | URL) => entries.delete(keyOf(key))),
  };
}

function response(
  body: string,
  init: { status?: number; redirected?: boolean; type?: ResponseType; url?: string } = {},
) {
  const res = new Response(body, { status: init.status ?? 200 });
  if (init.redirected) Object.defineProperty(res, "redirected", { value: true });
  if (init.type) Object.defineProperty(res, "type", { value: init.type });
  if (init.url) Object.defineProperty(res, "url", { value: init.url });
  const clone = res.clone.bind(res);
  res.clone = () => {
    const copy = clone();
    if (init.redirected) Object.defineProperty(copy, "redirected", { value: true });
    return copy;
  };
  return res;
}

function setup(fetch: (request: Request) => Promise<Response>) {
  const cache = createCache();
  const pending: Promise<unknown>[] = [];
  const fallback = vi.fn(async () => new Response("offline page", { status: 503 }));
  const deps = {
    fetch: vi.fn(fetch),
    openCache: async () => cache,
    fallback,
    waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
    origin: ORIGIN,
    timeoutMs: 1_000,
  };
  return { cache, pending, fallback, deps, settle: () => Promise.all(pending) };
}

const navigate = (path: string) => new Request(`${ORIGIN}${path}`);

describe("pageCacheKey", () => {
  it("ignores the task search param and the hash", () => {
    expect(pageCacheKey(`${ORIGIN}/lists/1?task=abc#x`)).toBe(`${ORIGIN}/lists/1`);
    expect(pageCacheKey(`${ORIGIN}/lists/1?task=abc`)).toBe(pageCacheKey(`${ORIGIN}/lists/1`));
  });

  it("keeps other search params", () => {
    expect(pageCacheKey(`${ORIGIN}/planned?view=week&task=abc`)).toBe(
      `${ORIGIN}/planned?view=week`,
    );
  });
});

describe("isCacheablePage", () => {
  it("accepts a successful same-origin page", () => {
    expect(isCacheablePage(response("ok", { url: `${ORIGIN}/planned` }), ORIGIN)).toBe(true);
  });

  it("rejects errors, redirects, opaque and foreign responses", () => {
    expect(isCacheablePage(response("boom", { status: 500 }), ORIGIN)).toBe(false);
    expect(isCacheablePage(response("missing", { status: 404 }), ORIGIN)).toBe(false);
    expect(isCacheablePage(response("login", { redirected: true }), ORIGIN)).toBe(false);
    expect(isCacheablePage(response("", { type: "opaqueredirect" }), ORIGIN)).toBe(false);
    expect(isCacheablePage(response("x", { url: "https://accounts.google.com/" }), ORIGIN)).toBe(
      false,
    );
  });
});

describe("trimCache", () => {
  it("deletes the oldest entries over the limit", async () => {
    const cache = createCache();
    for (const path of ["/a", "/b", "/c", "/d"]) {
      await cache.put(`${ORIGIN}${path}`, new Response(path));
    }

    await trimCache(cache, 2);

    expect([...cache.entries.keys()]).toEqual([`${ORIGIN}/c`, `${ORIGIN}/d`]);
  });
});

describe("handleNavigation", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the network response and caches it under the normalised key", async () => {
    const { cache, deps, settle } = setup(async () => response("fresh"));

    const result = await handleNavigation(navigate("/lists/1?task=abc"), deps);
    await settle();

    expect(await result.text()).toBe("fresh");
    expect([...cache.entries.keys()]).toEqual([`${ORIGIN}/lists/1`]);
  });

  it("stores one entry for the same page opened with different tasks", async () => {
    const { cache, deps, settle } = setup(async () => response("page"));

    await handleNavigation(navigate("/lists/1?task=a"), deps);
    await handleNavigation(navigate("/lists/1?task=b"), deps);
    await handleNavigation(navigate("/lists/1"), deps);
    await settle();

    expect(cache.entries.size).toBe(1);
  });

  it("caches inside waitUntil", async () => {
    const { cache, pending, deps } = setup(async () => response("fresh"));

    await handleNavigation(navigate("/planned"), deps);

    expect(pending).toHaveLength(1);
    await Promise.all(pending);
    expect(cache.put).toHaveBeenCalledTimes(1);
  });

  it("does not cache errors or redirected responses, but still returns them", async () => {
    const error = setup(async () => response("boom", { status: 500 }));
    expect((await handleNavigation(navigate("/planned"), error.deps)).status).toBe(500);
    await error.settle();
    expect(error.cache.put).not.toHaveBeenCalled();

    const redirected = setup(async () => response("login form", { redirected: true }));
    await handleNavigation(navigate("/planned"), redirected.deps);
    await redirected.settle();
    expect(redirected.cache.put).not.toHaveBeenCalled();
  });

  it("keeps the cache within the limit", async () => {
    const { cache, deps, settle } = setup(async () => response("page"));

    for (const path of ["/a", "/b", "/c"]) {
      await handleNavigation(navigate(path), { ...deps, maxEntries: 2 });
      await settle();
    }

    expect([...cache.entries.keys()]).toEqual([`${ORIGIN}/b`, `${ORIGIN}/c`]);
  });

  it("falls back to the cached page when the network fails", async () => {
    const { cache, deps, fallback } = setup(async () => {
      throw new TypeError("Failed to fetch");
    });
    cache.entries.set(`${ORIGIN}/lists/1`, new Response("cached"));

    const result = await handleNavigation(navigate("/lists/1?task=abc"), deps);

    expect(await result.text()).toBe("cached");
    expect(fallback).not.toHaveBeenCalled();
  });

  it("falls back to the offline page when nothing is cached", async () => {
    const { deps, fallback } = setup(async () => {
      throw new TypeError("Failed to fetch");
    });

    const result = await handleNavigation(navigate("/lists/1"), deps);

    expect(await result.text()).toBe("offline page");
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it("serves the cached page when the network hangs, then refreshes the cache", async () => {
    vi.useFakeTimers();
    let respond: (response: Response) => void = () => {};
    const { cache, deps, settle } = setup(() => new Promise((resolve) => (respond = resolve)));
    cache.entries.set(`${ORIGIN}/planned`, new Response("cached"));

    const navigation = handleNavigation(navigate("/planned"), deps);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await (await navigation).text()).toBe("cached");

    respond(response("fresh"));
    await settle();
    await settle();
    expect(await cache.entries.get(`${ORIGIN}/planned`)!.text()).toBe("fresh");
  });

  it("waits for a slow network when there is no cached page", async () => {
    vi.useFakeTimers();
    let respond: (response: Response) => void = () => {};
    const { deps, fallback } = setup(() => new Promise((resolve) => (respond = resolve)));

    const navigation = handleNavigation(navigate("/planned"), deps);
    await vi.advanceTimersByTimeAsync(5_000);
    respond(response("slow but fresh"));

    expect(await (await navigation).text()).toBe("slow but fresh");
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe("prewarmPages", () => {
  it("caches app shell routes but skips redirected (signed-out) and failed ones", async () => {
    const cache = createCache();
    const fetch = vi.fn(async (url: string) => {
      if (url === "/planned") return response("planned");
      if (url === "/settings") return response("login form", { redirected: true });
      throw new TypeError("Failed to fetch");
    });

    await prewarmPages(["/context", "/planned", "/settings"], {
      fetch,
      openCache: async () => cache,
      origin: ORIGIN,
    });

    expect([...cache.entries.keys()]).toEqual([`${ORIGIN}/planned`]);
  });
});
