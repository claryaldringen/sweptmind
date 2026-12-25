import { ApolloLink, HttpLink } from "@apollo/client";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { ErrorLink } from "@apollo/client/link/error";
import { RetryLink } from "@apollo/client/link/retry";
import { ApolloClient, InMemoryCache } from "@apollo/client-integration-nextjs";
import { createCachePersistence, createGateLink } from "./cache-persistence";
import { registerClientData } from "./clear-client-data";
import { reportDomainError } from "./domain-errors";
import { shouldRetry } from "./errors";
import { createOfflineLink } from "./offline-link";
import { syncManager } from "./sync-manager";

export { CACHE_KEY } from "./cache-persistence";

let resolveCacheReady: () => void = () => {};
const cacheReady = new Promise<void>((resolve) => {
  resolveCacheReady = resolve;
});

/**
 * Resolves once the browser client has its persisted cache back in memory.
 * Queries that should paint from the cache wait for this (see AppDataProvider).
 */
export function whenCacheReady(): Promise<void> {
  return cacheReady;
}

export function makeClient() {
  const isBrowser = typeof window !== "undefined";

  const errorLink = new ErrorLink(({ error, operation }) => {
    if (CombinedGraphQLErrors.is(error)) {
      // A rejection with a code the user should hear about (toast, see DomainErrorToaster)
      reportDomainError(error, operation);
      error.errors.forEach(({ message }) => {
        console.error(`[GraphQL error]: ${message}`);
      });
    } else {
      console.error(`[Network error]: ${error}`);
    }
  });

  const retryLink = new RetryLink({
    delay: { initial: 1000, max: 10000, jitter: true },
    attempts: { max: 3, retryIf: shouldRetry },
  });

  const httpLink = new HttpLink({
    uri: "/api/graphql",
    fetchOptions: { cache: "default" },
  });

  const cache = new InMemoryCache();

  // The persisted cache is in IndexedDB, which can only be read asynchronously.
  // Until it is back, requests wait at the gate link and AppDataProvider reports
  // "loading" – the first paint shows the loading state for a few milliseconds
  // instead of the app parsing megabytes of JSON from localStorage before it.
  const persistence = isBrowser ? createCachePersistence(cache) : null;

  const links: ApolloLink[] = [errorLink];
  if (persistence) links.push(createGateLink(persistence.ready));
  links.push(createOfflineLink(syncManager), retryLink, httpLink);

  const client = new ApolloClient({
    cache,
    link: ApolloLink.from(links),
    defaultOptions: {
      watchQuery: {
        fetchPolicy: "cache-first",
      },
    },
  });

  if (persistence) {
    registerClientData({ client, persistence });

    // Clearing the store (account deletion, sign-out) must not leave its copy on the device
    client.onClearStore(() => persistence.drop());

    // Replay waits for the restored cache too (its requests pass the gate link)
    syncManager.attach(client);

    void persistence.ready.then(resolveCacheReady);

    // The debounced write may not have happened yet when the tab is closed
    const flush = () => void persistence.flush();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush();
    });
  }

  return client;
}
