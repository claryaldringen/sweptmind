"use client";

import {
  createContext,
  useContext,
  useCallback,
  useMemo,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { useUserLocation } from "@/hooks/use-user-location";
import { useAppData } from "@/components/providers/app-data-provider";
import { isNearby as checkNearby } from "@/lib/geo";

interface NearbyContextValue {
  userLatitude: number | null;
  userLongitude: number | null;
  isTracking: boolean;
  isSupported: boolean;
  isApproximate: boolean;
  error: string | null;
  startTracking: () => void;
  stopTracking: () => void;
  isNearby: (lat: number, lon: number, radiusKm?: number) => boolean;
  nearbyLocationIds: string[];
}

const NearbyContext = createContext<NearbyContextValue | null>(null);

export function NearbyProvider({ children }: { children: ReactNode }) {
  const { position, error, isSupported, isTracking, isApproximate, startTracking, stopTracking } =
    useUserLocation();

  const { locations } = useAppData();
  const hasLocations = locations.length > 0;

  // Watch the position only for users who have a place to be near to. Everyone else
  // would pay for it (battery, a permission prompt) and get nothing; the Nearby page
  // can still start tracking by hand.
  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (hasLocations && isSupported && !isTracking) {
      autoStartedRef.current = true;
      startTracking();
    } else if (!hasLocations && isTracking && autoStartedRef.current) {
      autoStartedRef.current = false;
      stopTracking();
    }
  }, [hasLocations, isSupported, isTracking, startTracking, stopTracking]);

  const latitude = position?.latitude ?? null;
  const longitude = position?.longitude ?? null;

  const isNearby = useCallback(
    (lat: number, lon: number, radiusKm?: number) => {
      if (latitude == null || longitude == null) return false;
      return checkNearby(latitude, longitude, lat, lon, radiusKm);
    },
    [latitude, longitude],
  );

  const nearbyLocationIds = useMemo(() => {
    if (latitude == null || longitude == null) return [];
    return locations
      .filter((loc) => checkNearby(latitude, longitude, loc.latitude, loc.longitude, loc.radius))
      .map((loc) => loc.id);
  }, [latitude, longitude, locations]);

  // Memoised: the provider also re-renders with every task change (useAppData), and a
  // fresh object would re-render every consumer along with it.
  const value = useMemo<NearbyContextValue>(
    () => ({
      userLatitude: latitude,
      userLongitude: longitude,
      isTracking,
      isSupported,
      isApproximate,
      error,
      startTracking,
      stopTracking,
      isNearby,
      nearbyLocationIds,
    }),
    [
      latitude,
      longitude,
      isTracking,
      isSupported,
      isApproximate,
      error,
      startTracking,
      stopTracking,
      isNearby,
      nearbyLocationIds,
    ],
  );

  return <NearbyContext.Provider value={value}>{children}</NearbyContext.Provider>;
}

export function useNearby(): NearbyContextValue {
  const ctx = useContext(NearbyContext);
  if (!ctx) throw new Error("useNearby must be used within NearbyProvider");
  return ctx;
}
