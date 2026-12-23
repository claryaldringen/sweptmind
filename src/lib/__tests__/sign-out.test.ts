import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  platform: "web",
  calls: [] as string[],
  signOut: vi.fn(),
  removeNativePushSubscription: vi.fn(),
  unregister: vi.fn(),
  removeAllGeofences: vi.fn(),
  setPushToken: vi.fn(),
}));

vi.mock("next-auth/react", () => ({ signOut: mocks.signOut }));
vi.mock("@sweptmind/native-bridge", () => ({
  getPlatform: () => mocks.platform,
  getPushAdapter: () => ({ unregister: mocks.unregister }),
  getLocationAdapter: () => ({ removeAllGeofences: mocks.removeAllGeofences }),
}));
vi.mock("@/hooks/use-native-push", () => ({
  removeNativePushSubscription: mocks.removeNativePushSubscription,
}));
vi.mock("@/lib/apollo/client", () => ({ CACHE_KEY: "apollo-cache-persist" }));
vi.mock("@/lib/native-preferences", () => ({
  nativePreferences: { setPushToken: mocks.setPushToken },
}));

import { signOutAndCleanUp } from "../sign-out";

const record = (name: string) => async () => {
  mocks.calls.push(name);
};

describe("signOutAndCleanUp", () => {
  const removeItem = vi.fn((key: string) => {
    mocks.calls.push(`removeItem:${key}`);
  });
  const client = { clearStore: vi.fn(record("clearStore")) };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.calls = [];
    mocks.platform = "web";
    mocks.signOut.mockImplementation(record("signOut"));
    mocks.removeNativePushSubscription.mockImplementation(record("serverUnsubscribe"));
    mocks.unregister.mockImplementation(record("unregister"));
    mocks.removeAllGeofences.mockImplementation(record("removeAllGeofences"));
    vi.stubGlobal("localStorage", { removeItem });
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("v nativní aplikaci zruší push i geofence a smaže cache, teprve pak odhlásí", async () => {
    mocks.platform = "android";

    await signOutAndCleanUp({ client });

    expect(mocks.calls).toEqual([
      "serverUnsubscribe",
      "unregister",
      "removeAllGeofences",
      "clearStore",
      "removeItem:apollo-cache-persist",
      "signOut",
    ]);
    expect(mocks.setPushToken).toHaveBeenCalledWith(null);
    expect(mocks.signOut).toHaveBeenCalledWith({ callbackUrl: "/login" });
  });

  it("token na zařízení zruší, i když server neodpoví, a odhlášení doběhne", async () => {
    mocks.platform = "android";
    mocks.removeNativePushSubscription.mockRejectedValue(new Error("offline"));
    mocks.removeAllGeofences.mockRejectedValue(new Error("plugin missing"));

    await signOutAndCleanUp({ client });

    expect(mocks.unregister).toHaveBeenCalled();
    expect(mocks.setPushToken).toHaveBeenCalledWith(null);
    expect(mocks.calls.at(-1)).toBe("signOut");
  });

  it("zaseknutý krok odhlášení nezablokuje", async () => {
    vi.useFakeTimers();
    mocks.platform = "android";
    mocks.removeNativePushSubscription.mockReturnValue(new Promise(() => {}));

    const done = signOutAndCleanUp({ client });
    await vi.advanceTimersByTimeAsync(5000);
    await done;

    expect(mocks.removeAllGeofences).toHaveBeenCalled();
    expect(mocks.signOut).toHaveBeenCalled();
  });

  it("na webu odhlásí web push tohoto prohlížeče a geofence neřeší", async () => {
    const subscription = {
      endpoint: "https://push.example/abc",
      unsubscribe: vi.fn(record("subscription.unsubscribe")),
    };
    const fetchMock = vi.fn(async () => {
      mocks.calls.push("fetch");
      return { ok: true };
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("navigator", {
      serviceWorker: {
        getRegistration: async () => ({
          pushManager: { getSubscription: async () => subscription },
        }),
      },
    });

    await signOutAndCleanUp({ client, callbackUrl: "/bye" });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/push/unsubscribe",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ endpoint: "https://push.example/abc" }),
      }),
    );
    expect(mocks.calls).toEqual([
      "fetch",
      "subscription.unsubscribe",
      "clearStore",
      "removeItem:apollo-cache-persist",
      "signOut",
    ]);
    expect(mocks.removeAllGeofences).not.toHaveBeenCalled();
    expect(mocks.unregister).not.toHaveBeenCalled();
    expect(mocks.signOut).toHaveBeenCalledWith({ callbackUrl: "/bye" });
  });

  it("bez service workeru a bez Apollo klienta jen smaže uloženou cache a odhlásí", async () => {
    vi.stubGlobal("navigator", {});

    await signOutAndCleanUp({});

    expect(mocks.calls).toEqual(["removeItem:apollo-cache-persist", "signOut"]);
  });
});
