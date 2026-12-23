"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { haversineDistance } from "@/lib/geo";

interface Position {
  latitude: number;
  longitude: number;
}

interface UseUserLocationReturn {
  position: Position | null;
  error: string | null;
  isSupported: boolean;
  isTracking: boolean;
  isApproximate: boolean;
  startTracking: () => void;
  stopTracking: () => void;
}

const POSITION_CACHE_KEY = "sweptmind-last-position";

/**
 * A fix closer than this to the last accepted one is ignored: every accepted fix
 * re-renders whatever shows "nearby" state, and the smallest location radius is far
 * larger than GPS jitter.
 */
export const MIN_MOVE_KM = 0.05;

/** The cached position is refreshed at least this often while the user stays put. */
const CACHE_REFRESH_MS = 10 * 60 * 1000;

function getCachedPosition(): Position | null {
  try {
    const stored = localStorage.getItem(POSITION_CACHE_KEY);
    if (!stored) return null;
    const { latitude, longitude, ts } = JSON.parse(stored);
    // Use cached position if less than 30 minutes old
    if (Date.now() - ts > 30 * 60 * 1000) return null;
    return { latitude, longitude };
  } catch {
    return null;
  }
}

function cachePosition(pos: Position) {
  try {
    localStorage.setItem(
      POSITION_CACHE_KEY,
      JSON.stringify({ latitude: pos.latitude, longitude: pos.longitude, ts: Date.now() }),
    );
  } catch {
    /* quota exceeded — ignore */
  }
}

async function fetchIpLocation(): Promise<Position | null> {
  // Try multiple providers — ipapi.co has aggressive rate limits
  const providers: Array<() => Promise<Position | null>> = [
    async () => {
      const res = await fetch("https://ipapi.co/json/");
      if (!res.ok) return null;
      const data = await res.json();
      if (typeof data.latitude === "number" && typeof data.longitude === "number") {
        return { latitude: data.latitude, longitude: data.longitude };
      }
      return null;
    },
    async () => {
      const res = await fetch("https://ip-api.com/json/?fields=lat,lon");
      if (!res.ok) return null;
      const data = await res.json();
      if (typeof data.lat === "number" && typeof data.lon === "number") {
        return { latitude: data.lat, longitude: data.lon };
      }
      return null;
    },
  ];
  for (const provider of providers) {
    try {
      const pos = await provider();
      if (pos) return pos;
    } catch {
      /* try next */
    }
  }
  return null;
}

export function useUserLocation(): UseUserLocationReturn {
  const [position, setPosition] = useState<Position | null>(() => getCachedPosition());
  const [error, setError] = useState<string | null>(null);
  const [isTracking, setIsTracking] = useState(false);
  const [isApproximate, setIsApproximate] = useState(() => getCachedPosition() !== null);
  const watchIdRef = useRef<number | null>(null);
  const ipFetchedRef = useRef(false);
  const hasGeoPositionRef = useRef(false);
  /** Last fix that was let through to state (null until the first one) */
  const lastFixRef = useRef<Position | null>(null);
  const cachedAtRef = useRef(0);

  const isSupported = typeof window !== "undefined" && "geolocation" in navigator;

  const tryIpFallback = useCallback(async () => {
    if (ipFetchedRef.current) return;
    ipFetchedRef.current = true;
    // Don't replace a good geolocation position with less accurate IP data
    if (hasGeoPositionRef.current) return;
    const ipPos = await fetchIpLocation();
    if (ipPos && !hasGeoPositionRef.current) {
      setPosition(ipPos);
      setIsApproximate(true);
      setIsTracking(true);
    }
  }, []);

  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setIsTracking(false);
  }, []);

  const acceptFix = useCallback((p: Position) => {
    const last = lastFixRef.current;
    const now = Date.now();
    const moved =
      !last ||
      haversineDistance(last.latitude, last.longitude, p.latitude, p.longitude) >= MIN_MOVE_KM;
    if (moved) {
      lastFixRef.current = p;
      setPosition(p);
    }
    if (moved || now - cachedAtRef.current >= CACHE_REFRESH_MS) {
      cachedAtRef.current = now;
      cachePosition(lastFixRef.current ?? p);
    }
    hasGeoPositionRef.current = true;
    // No-ops (and no re-render) when unchanged
    setIsApproximate(false);
    setError(null);
  }, []);

  const startTracking = useCallback(() => {
    if (!isSupported) {
      setError("Geolocation is not supported");
      tryIpFallback();
      return;
    }

    setError(null);
    setIsTracking(true);
    if (watchIdRef.current !== null) return;

    // Low accuracy (network/Wi-Fi) on purpose: "am I within a few hundred metres of a
    // saved place" does not need GPS, and a GPS watch running for as long as the app is
    // open drains the battery. maximumAge lets the first fix come from the OS cache.
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => acceptFix({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      (err) => {
        setError(err.message);
        tryIpFallback();
      },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 5 * 60 * 1000 },
    );
  }, [isSupported, tryIpFallback, acceptFix]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  return { position, error, isSupported, isTracking, isApproximate, startTracking, stopTracking };
}
