"use client";

import { useCallback, useMemo } from "react";
import { useAppData } from "@/components/providers/app-data-provider";
import { useNearby } from "@/components/providers/nearby-provider";
import { resolveTaskPlaces, type PlacedTask } from "@/domain/services/geofence-registrations";

/**
 * Is the user within reach of a place where the task can be done? Uses the same places and
 * radii as the location reminders (geofences): the task's own location and radius, its
 * list's location with the list's radius and its tags' locations with the tags' radii.
 */
export function useTaskNearby(): (task: PlacedTask) => boolean {
  const { lists, tags, locations } = useAppData();
  const { isNearby } = useNearby();

  const listsById = useMemo(() => new Map(lists.map((l) => [l.id, l])), [lists]);
  const tagsById = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
  const locationsById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);

  return useCallback(
    (task: PlacedTask) =>
      resolveTaskPlaces(task, listsById, tagsById, locationsById).some(({ location, radiusKm }) =>
        isNearby(location.latitude, location.longitude, radiusKm),
      ),
    [listsById, tagsById, locationsById, isNearby],
  );
}
