import { signOut } from "next-auth/react";
import { getLocationAdapter, getPlatform, getPushAdapter } from "@sweptmind/native-bridge";
import { removeNativePushSubscription } from "@/hooks/use-native-push";
import { CACHE_KEY } from "@/lib/apollo/client";
import { nativePreferences } from "@/lib/native-preferences";

/** A step that can't reach the server (offline) must not keep the user signed in. */
const STEP_TIMEOUT_MS = 5000;

/** The part of ApolloClient the cleanup needs. */
interface ClearableStore {
  clearStore(): Promise<unknown>;
}

function withTimeout<T>(promise: Promise<T>, ms = STEP_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Runs one cleanup step; a failure is logged and never blocks the sign-out. */
async function step(name: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await withTimeout(run());
  } catch (err) {
    console.warn(`[sign-out] ${name} failed:`, err);
  }
}

/**
 * Stops this device from getting the account's push reminders: removes its subscription on
 * the server (needs the session, so it runs before signing out) and drops the token /
 * browser subscription itself, which works even when the server can't be reached.
 */
async function removeDevicePush(native: boolean): Promise<void> {
  if (native) {
    try {
      await removeNativePushSubscription();
    } finally {
      // The token is deleted on the device next; a row the server keeps points nowhere
      nativePreferences.setPushToken(null);
      await getPushAdapter().unregister();
    }
    return;
  }

  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  // Not `ready` — that never resolves without a service worker (dev, Electron)
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager?.getSubscription();
  if (!subscription) return;
  try {
    await fetch("/api/push/unsubscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });
  } finally {
    await subscription.unsubscribe();
  }
}

/**
 * Drops the cached data of the account, including the copy kept for offline use.
 *
 * JOIN POINT: src/lib/apollo is getting an exported `clearClientData()` (async, no
 * arguments) that does this and more. After the merge replace the body of this helper with
 * `await clearClientData()` and drop the `client` parameter here and in signOutAndCleanUp.
 */
async function clearCachedClientData(client: ClearableStore | undefined): Promise<void> {
  await client?.clearStore().catch(() => {});
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {
    // Storage unavailable — nothing persisted
  }
}

/**
 * Signs out and leaves nothing of the account on the device: no push reminders, no location
 * reminders (the OS would keep announcing the stored task titles) and no cached data.
 * Per-device preferences (push switched off, location reminders on) stay — whoever signs in
 * next gets their own data registered again by the app.
 */
export async function signOutAndCleanUp(options: {
  /** The Apollo client whose cache holds the account's data. */
  client?: ClearableStore;
  callbackUrl?: string;
}): Promise<void> {
  const platform = getPlatform();
  const native = platform === "ios" || platform === "android";

  await step("push", () => removeDevicePush(native));
  if (native) {
    await step("geofences", () => getLocationAdapter().removeAllGeofences());
  }
  await step("cache", () => clearCachedClientData(options.client));

  await signOut({ callbackUrl: options.callbackUrl ?? "/login" });
}
