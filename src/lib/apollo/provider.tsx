"use client";

import { createContext, useContext, useState, useEffect, useMemo } from "react";
import { ApolloNextAppProvider } from "@apollo/client-integration-nextjs";
import { makeClient, whenCacheReady } from "./client";
import { syncManager, type SyncState } from "./sync-manager";

interface SyncContextType {
  syncState: SyncState;
  pendingCount: number;
  /** Offline changes the server refused when they were replayed */
  failedCount: number;
  dismissFailures: () => void;
}

const dismissFailures = () => syncManager.dismissFailures();

const SyncContext = createContext<SyncContextType>({
  syncState: "idle",
  pendingCount: 0,
  failedCount: 0,
  dismissFailures,
});

export const useSyncState = () => useContext(SyncContext);

const CacheReadyContext = createContext(false);

/** False until the persisted Apollo cache has been restored from IndexedDB. */
export const useCacheReady = () => useContext(CacheReadyContext);

export function ApolloProvider({ children }: { children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState(() => syncManager.getSnapshot());
  const [cacheReady, setCacheReady] = useState(false);

  useEffect(() => syncManager.subscribe(setSnapshot), []);

  useEffect(() => {
    let active = true;
    void whenCacheReady().then(() => {
      if (active) setCacheReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const sync = useMemo(
    () => ({
      syncState: snapshot.state,
      pendingCount: snapshot.pendingCount,
      failedCount: snapshot.failedCount,
      dismissFailures,
    }),
    [snapshot],
  );

  return (
    <SyncContext.Provider value={sync}>
      <CacheReadyContext.Provider value={cacheReady}>
        <ApolloNextAppProvider makeClient={makeClient}>{children}</ApolloNextAppProvider>
      </CacheReadyContext.Provider>
    </SyncContext.Provider>
  );
}
