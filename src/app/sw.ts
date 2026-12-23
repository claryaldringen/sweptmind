/// <reference no-default-lib="true" />
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { defaultCache } from "@serwist/turbopack/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { NetworkOnly, Serwist } from "serwist";
import { handleNavigation, PAGES_CACHE, prewarmPages } from "../lib/sw/page-cache";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: false,
  clientsClaim: true,
  navigationPreload: false,
  runtimeCaching: [
    // Downloaded attachments and payment QR codes are private and must not sit in a cache
    {
      matcher: ({ url, sameOrigin }) =>
        sameOrigin &&
        (url.pathname.startsWith("/api/attachments/") || url.pathname.startsWith("/api/payments/")),
      handler: new NetworkOnly(),
    },
    ...defaultCache,
  ],
});

// Allow the client to trigger skipWaiting when user clicks "Update"
self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// Pre-warm cache with key app routes after activation
const APP_SHELL_ROUTES = ["/context", "/planned", "/settings"];

const openPagesCache = () => caches.open(PAGES_CACHE);

self.addEventListener("activate", (event) => {
  event.waitUntil(
    prewarmPages(APP_SHELL_ROUTES, {
      fetch: (url) => fetch(url),
      openCache: openPagesCache,
      origin: self.location.origin,
    }).catch(() => {}),
  );
});

async function offlineFallback(request: Request): Promise<Response> {
  const cached = await caches.match(request);
  if (cached) return cached;
  const offlinePage = await caches.match("/~offline");
  return (
    offlinePage ??
    new Response("Offline", {
      status: 503,
      headers: { "Content-Type": "text/plain" },
    })
  );
}

// Handle navigation requests with guaranteed offline fallback.
// Registered BEFORE serwist.addEventListeners() so we intercept navigations first.
// Serwist still handles all non-navigation requests (JS, CSS, images, API, RSC payloads).
// Network first with a timeout, then the cached page, then the precached offline page.
self.addEventListener("fetch", (event) => {
  if (event.request.mode === "navigate") {
    event.respondWith(
      handleNavigation(event.request, {
        fetch: (request) => fetch(request),
        openCache: openPagesCache,
        fallback: offlineFallback,
        waitUntil: (promise) => event.waitUntil(promise),
        origin: self.location.origin,
      }),
    );
  }
});

// Serwist handles everything else (static assets, API calls, RSC payloads, etc.)
serwist.addEventListeners();

self.addEventListener("push", (event) => {
  if (!event.data) return;
  try {
    const data = event.data.json();
    event.waitUntil(
      self.registration.showNotification(data.title ?? "SweptMind", {
        body: data.body ?? "",
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        data: { url: data.url ?? "/" },
        ...(data.tag ? { tag: data.tag } : {}),
      }),
    );
  } catch {
    // Ignore malformed push payloads
  }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data?.url as string) ?? "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((clients) => {
      for (const client of clients) {
        if (new URL(client.url).pathname === url.split("?")[0] && "focus" in client) {
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
