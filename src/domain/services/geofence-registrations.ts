/**
 * Location reminders: one geofence per place (location + radius) where an actionable task can
 * be done. The Android app registers them with the OS, and the server computes the same ones
 * so the app can check, right before showing a notification, that the place still has one.
 */
import { isFutureTask } from "./task-visibility";

/** Android allows 100 geofences per app; keep a margin. (iOS would need 20 — Android-only for now.) */
export const MAX_GEOFENCES = 90;
const MIN_RADIUS_METERS = 200;
const NOTIFICATION_URL = "/context";
const BODY_MAX_TITLES = 3;

/** What decides where a task can be done: its own location, its list and its tags. */
export interface PlacedTask {
  listId: string;
  locationId: string | null;
  locationRadius: number | null; // km, null = location's default radius
  tags?: { id: string }[] | null;
}

export interface GeofenceTask extends PlacedTask {
  title: string;
  isCompleted: boolean;
  dueDate: string | null;
  reminderAt: string | null;
  recurrence?: string | null;
  blockedByTaskId?: string | null;
  blockedByTaskIsCompleted?: boolean | null;
}

/** A list or a tag — both can carry a location for all their tasks. */
export interface GeofenceLocatable {
  id: string;
  locationId: string | null;
  locationRadius: number | null;
}

export interface PlaceLocation {
  id: string;
  latitude: number;
  longitude: number;
  radius: number; // km
}

export interface GeofenceLocation extends PlaceLocation {
  name: string;
}

export interface GeofenceRegistration {
  identifier: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  notificationTitle: string;
  notificationBody: string;
  /** App path opened when the notification is tapped */
  notificationUrl: string;
}

/** A place where a task can be done, with the radius (km) that applies to it there. */
export interface TaskPlace<L extends PlaceLocation = PlaceLocation> {
  location: L;
  radiusKm: number;
}

/**
 * Places where a task can be done — the same rules for geofences, the Context page and the
 * "Nearby" count: the task's own location (with the task's radius), its list's location
 * (with the list's radius) and the locations of its tags (with each tag's radius). A missing
 * radius falls back to the location's own.
 */
export function resolveTaskPlaces<L extends PlaceLocation>(
  task: PlacedTask,
  listsById: ReadonlyMap<string, GeofenceLocatable>,
  tagsById: ReadonlyMap<string, GeofenceLocatable>,
  locationsById: ReadonlyMap<string, L>,
): TaskPlace<L>[] {
  const places: TaskPlace<L>[] = [];
  const add = (locationId: string | null | undefined, radiusKm: number | null | undefined) => {
    const location = locationId ? locationsById.get(locationId) : undefined;
    if (location) places.push({ location, radiusKm: radiusKm ?? location.radius });
  };

  add(task.locationId, task.locationRadius);

  const list = listsById.get(task.listId);
  add(list?.locationId, list?.locationRadius);

  for (const taskTag of task.tags ?? []) {
    const tag = tagsById.get(taskTag.id);
    add(tag?.locationId, tag?.locationRadius);
  }
  return places;
}

/** Notification text: the first few task titles, the rest as a count ("A, B, C and 2 more"). */
export function formatGeofenceBody(
  titles: string[],
  andMore: (shownTitles: string, restCount: number) => string,
): string {
  const shown = titles.slice(0, BODY_MAX_TITLES).join(", ");
  const rest = titles.length - BODY_MAX_TITLES;
  return rest > 0 ? andMore(shown, rest) : shown;
}

/**
 * One geofence per (location, radius) with at least one actionable task — at most
 * [maxGeofences] (default [MAX_GEOFENCES], the OS limit), the places with most tasks first.
 */
export function buildGeofenceRegistrations(input: {
  tasks: GeofenceTask[];
  lists: GeofenceLocatable[];
  tags: GeofenceLocatable[];
  locations: GeofenceLocation[];
  today: string;
  formatBody: (taskTitles: string[]) => string;
  maxGeofences?: number;
}): GeofenceRegistration[] {
  const locationsById = new Map(input.locations.map((l) => [l.id, l]));
  const listsById = new Map(input.lists.map((l) => [l.id, l]));
  const tagsById = new Map(input.tags.map((t) => [t.id, t]));

  const groups = new Map<
    string,
    { location: GeofenceLocation; radiusMeters: number; titles: string[] }
  >();

  for (const task of input.tasks) {
    if (task.isCompleted || isFutureTask(task, input.today)) continue;

    const seen = new Set<string>();
    for (const { location, radiusKm } of resolveTaskPlaces(
      task,
      listsById,
      tagsById,
      locationsById,
    )) {
      const radiusMeters = Math.max(Math.round(radiusKm * 1000), MIN_RADIUS_METERS);
      const key = `location:${location.id}:${radiusMeters}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const group = groups.get(key) ?? { location, radiusMeters, titles: [] };
      group.titles.push(task.title);
      groups.set(key, group);
    }
  }

  return [...groups.entries()]
    .sort(([, a], [, b]) => b.titles.length - a.titles.length)
    .slice(0, input.maxGeofences ?? MAX_GEOFENCES)
    .map(([identifier, { location, radiusMeters, titles }]) => ({
      identifier,
      latitude: location.latitude,
      longitude: location.longitude,
      radiusMeters,
      notificationTitle: location.name,
      notificationBody: input.formatBody(titles),
      notificationUrl: NOTIFICATION_URL,
    }));
}
