"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { isNativeApp, onAppUrlOpen } from "@sweptmind/native-bridge";
import { createAppLinkNavigator } from "@/lib/app-links";

function sessionStore(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/**
 * Android app: a https://sweptmind.com link tapped elsewhere (App Links) opens the app —
 * this takes the WebView to the page the link points at, on start and while running.
 */
export function NativeAppLinks() {
  const router = useRouter();

  useEffect(() => {
    if (!isNativeApp()) return;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    const handle = createAppLinkNavigator({
      origin: window.location.origin,
      navigate: (path) => router.push(path),
      storage: sessionStore(),
    });
    onAppUrlOpen(handle)
      .then((off) => {
        if (cancelled) off();
        else unsubscribe = off;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [router]);

  return null;
}
