import type { ApolloCache, DocumentNode, Reference } from "@apollo/client";

type Fields = Record<string, unknown>;

/**
 * Writes field values straight into a cached entity, for changes the user should see
 * before the server answers. Returns the way back: call it when the server refuses
 * the change, and every field that still holds the written value gets its previous
 * value again (a field changed by something else in the meantime is left alone).
 */
export function writeOptimisticFields(
  cache: ApolloCache,
  id: string | undefined,
  values: Fields,
): () => void {
  const previous: Fields = {};
  cache.modify({
    id,
    fields: Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        (current: unknown) => {
          previous[key] = current;
          return value;
        },
      ]),
    ),
  });

  return () => {
    cache.modify({
      id,
      fields: Object.fromEntries(
        Object.keys(previous).map((key) => [
          key,
          (current: unknown) => (Object.is(current, values[key]) ? previous[key] : current),
        ]),
      ),
    });
  };
}

/**
 * Makes sure a task is in the cached `activeTasks`. A task un-completed from a page of
 * completed tasks is not there (those pages are loaded outside the active set), so it
 * would stay under "Completed" until the next reload.
 *
 * Only a task the cache knows completely is added – `fragment` says which fields the
 * active set needs; a partial one would make the whole app-data query unreadable.
 */
export function ensureInActiveTasks(
  cache: ApolloCache,
  taskId: string,
  fragment: { fragment: DocumentNode; fragmentName: string },
): void {
  const id = cache.identify({ __typename: "Task", id: taskId });
  if (!id) return;
  if (!cache.readFragment({ id, ...fragment })) return;

  cache.modify({
    fields: {
      activeTasks(existing: readonly Reference[] = [], { readField, toReference }) {
        if (existing.some((ref) => readField("id", ref) === taskId)) return existing;
        const ref = toReference(id);
        return ref ? [...existing, ref] : existing;
      },
    },
  });
}
