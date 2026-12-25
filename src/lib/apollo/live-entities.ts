import type { ApolloCache, DocumentNode } from "@apollo/client";

export interface LiveEntityList<T> {
  /** For `useSyncExternalStore`: `onChange` runs when the cache changes one of the entities */
  subscribe(onChange: () => void): () => void;
  /** The entities as the cache has them now; the same array while nothing has changed */
  getSnapshot(): readonly T[];
}

/**
 * A list of entities that was loaded outside a watched query (the pages of completed
 * tasks), kept in step with the cache: an entity changed in the cache – by a mutation
 * result, an optimistic response or a direct write – is read from there, and one evicted
 * from the cache (deleted) drops out. Order and membership otherwise follow `loaded`.
 *
 * `query` reads one entity: a query whose only selection is the fragment the entities
 * were loaded with (`query { ...Fields }`), read with the entity as its root.
 *
 * An entity the cache holds only partly (a write that left a field out) keeps its loaded
 * form instead of disappearing.
 */
export function createLiveEntityList<T extends { id: string }>(
  cache: ApolloCache,
  typename: string,
  query: DocumentNode,
  loaded: readonly T[],
): LiveEntityList<T> {
  const entries = loaded.map((entity) => ({
    entity,
    id: cache.identify({ __typename: typename, id: entity.id }),
  }));
  let snapshot: readonly T[] = loaded;

  function read(): T[] {
    const result: T[] = [];
    for (const { entity, id } of entries) {
      if (!id) {
        result.push(entity);
        continue;
      }
      const diff = cache.diff<T>({ query, id, optimistic: true, returnPartialData: true });
      if (diff.complete && diff.result) {
        result.push(diff.result as T);
      } else if ((diff.result as { id?: unknown } | null)?.id !== undefined) {
        // Still in the cache, but not completely
        result.push(entity);
      }
      // else: evicted – the entity is gone
    }
    return result;
  }

  return {
    subscribe(onChange) {
      const unsubscribes = entries.flatMap(({ id }) =>
        id
          ? [
              cache.watch({
                query,
                id,
                optimistic: true,
                returnPartialData: true,
                callback: onChange,
              }),
            ]
          : [],
      );
      return () => {
        for (const unsubscribe of unsubscribes) unsubscribe();
      };
    },

    getSnapshot() {
      const next = read();
      const unchanged =
        next.length === snapshot.length && next.every((entity, i) => entity === snapshot[i]);
      if (!unchanged) snapshot = next;
      return snapshot;
    },
  };
}
