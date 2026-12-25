"use client";

import { useSyncExternalStore } from "react";
import { WifiOff, RefreshCw, AlertCircle, X } from "lucide-react";
import { useTranslations } from "@/lib/i18n";
import { useSyncState } from "@/lib/apollo/provider";

function subscribe(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function getSnapshot() {
  return navigator.onLine;
}

function getServerSnapshot() {
  return true;
}

export function OfflineIndicator() {
  const isOnline = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const { t } = useTranslations();
  const { syncState, pendingCount, failedCount, dismissFailures } = useSyncState();

  // Offline changes the server refused on replay (e.g. the task was deleted elsewhere)
  const failedNotice =
    failedCount > 0 ? (
      <div
        role="alert"
        className="flex items-center justify-center gap-2 bg-red-500 px-4 py-1.5 text-sm font-medium text-white"
      >
        <AlertCircle className="h-4 w-4 shrink-0" />
        <span>{t("common.syncFailedChanges", { count: failedCount })}</span>
        <button
          type="button"
          onClick={dismissFailures}
          aria-label={t("common.syncFailedDismiss")}
          className="rounded p-0.5 hover:bg-white/20"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    ) : null;

  // Changes still in the queue count as syncing even before the replay starts – the banner
  // must not disappear between "back online" and the queue being empty
  const syncing = syncState === "syncing" || (syncState === "idle" && pendingCount > 0);

  if (isOnline && !syncing && syncState === "idle") return failedNotice;

  if (isOnline && syncing) {
    return (
      <>
        {failedNotice}
        <div className="bg-blue-500 px-4 py-1.5 text-center text-sm font-medium text-white">
          <RefreshCw className="mr-2 inline h-4 w-4 animate-spin" />
          {t("common.syncing", { count: pendingCount })}
        </div>
      </>
    );
  }

  if (isOnline && syncState === "error") {
    return (
      <>
        {failedNotice}
        <div className="bg-red-500 px-4 py-1.5 text-center text-sm font-medium text-white">
          <AlertCircle className="mr-2 inline h-4 w-4" />
          {t("common.syncError")}
          {pendingCount > 0 && ` · ${t("common.pendingChanges", { count: pendingCount })}`}
        </div>
      </>
    );
  }

  return (
    <>
      {failedNotice}
      <div className="bg-yellow-500 px-4 py-1.5 text-center text-sm font-medium text-white">
        <WifiOff className="mr-2 inline h-4 w-4" />
        {t("common.offline")}
        {pendingCount > 0 && ` · ${t("common.pendingChanges", { count: pendingCount })}`}
      </div>
    </>
  );
}
