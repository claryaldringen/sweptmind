import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushSubscription } from "@/domain/entities/push-subscription";
import type { IPushSubscriptionRepository } from "@/domain/repositories/push-subscription.repository";
import { PUSH_CONCURRENCY, PUSH_TIMEOUT_MS, PushDispatcher, isGone } from "../push-dispatcher";

const sendNotification = vi.fn();
const loadWebPush = async () => ({ setVapidDetails: vi.fn(), sendNotification });

const fcmSend = vi.fn();
const loadMessaging = async () => ({ send: fcmSend });

function makeSub(n: number, platform = "web"): PushSubscription {
  return {
    id: `sub-${n}`,
    userId: "user-1",
    endpoint: `https://push.example/${n}`,
    p256dh: "p",
    auth: "a",
    platform,
    notifyDueDate: true,
    notifyReminder: true,
    createdAt: new Date(),
  };
}

function makeRepo(): IPushSubscriptionRepository {
  return {
    upsert: vi.fn(),
    deleteByEndpoint: vi.fn().mockResolvedValue(undefined),
    findFirstByUser: vi.fn(),
    updatePreferences: vi.fn(),
    findAllByUser: vi.fn(),
  };
}

const message = { title: "T", body: "B", url: "/context" };

describe("isGone", () => {
  it.each([403, 404, 410])("web push %i znamená mrtvou subscription", (statusCode) => {
    expect(isGone({ statusCode })).toBe(true);
  });

  it.each([400, 413, 429, 500, 502, 503])("web push %i je přechodná chyba", (statusCode) => {
    expect(isGone({ statusCode })).toBe(false);
  });

  it("FCM kódy neregistrovaného tokenu znamenají mrtvou subscription", () => {
    expect(isGone({ code: "messaging/registration-token-not-registered" })).toBe(true);
    expect(isGone({ code: "messaging/invalid-registration-token" })).toBe(true);
  });

  it("chyby konfigurace, sítě a timeouty subscription nemažou", () => {
    expect(isGone({ code: "messaging/mismatched-credential" })).toBe(false);
    expect(isGone({ code: "messaging/invalid-argument" })).toBe(false);
    expect(isGone({ code: "messaging/server-unavailable" })).toBe(false);
    expect(isGone(new Error("Socket timeout"))).toBe(false);
    expect(isGone({ code: "ECONNRESET" })).toBe(false);
    expect(isGone(null)).toBe(false);
  });
});

describe("PushDispatcher", () => {
  beforeEach(() => {
    vi.stubEnv("VAPID_PUBLIC_KEY", "public");
    vi.stubEnv("VAPID_PRIVATE_KEY", "private");
    sendNotification.mockReset();
    fcmSend.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("posílá souběžně, ale nejvýš PUSH_CONCURRENCY najednou", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    sendNotification.mockImplementation(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
    });
    const subs = Array.from({ length: PUSH_CONCURRENCY * 2 + 1 }, (_, i) => makeSub(i));

    const delivered = await new PushDispatcher(makeRepo(), loadWebPush, loadMessaging).send(
      subs,
      message,
    );

    expect(delivered).toBe(subs.length);
    expect(maxInFlight).toBe(PUSH_CONCURRENCY);
  });

  it("web push dostane timeout", async () => {
    sendNotification.mockResolvedValue(undefined);
    await new PushDispatcher(makeRepo(), loadWebPush, loadMessaging).send([makeSub(1)], message);
    expect(sendNotification).toHaveBeenCalledWith(expect.anything(), JSON.stringify(message), {
      timeout: PUSH_TIMEOUT_MS,
    });
  });

  it("pomalý endpoint nezdrží ostatní ve stejné dávce", async () => {
    const order: string[] = [];
    sendNotification.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith("/0")) await new Promise((resolve) => setTimeout(resolve, 30));
      order.push(sub.endpoint);
    });

    await new PushDispatcher(makeRepo(), loadWebPush, loadMessaging).send(
      [makeSub(0), makeSub(1), makeSub(2)],
      message,
    );

    expect(order).toEqual([
      "https://push.example/1",
      "https://push.example/2",
      "https://push.example/0",
    ]);
  });

  it("maže jen trvale mrtvé subscriptions a počítá jen doručené", async () => {
    sendNotification.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith("/1")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      if (sub.endpoint.endsWith("/2")) throw Object.assign(new Error("vapid"), { statusCode: 403 });
      if (sub.endpoint.endsWith("/3")) throw Object.assign(new Error("busy"), { statusCode: 503 });
      if (sub.endpoint.endsWith("/4")) throw new Error("Socket timeout");
    });
    const repo = makeRepo();

    const delivered = await new PushDispatcher(repo, loadWebPush, loadMessaging).send(
      [makeSub(0), makeSub(1), makeSub(2), makeSub(3), makeSub(4)],
      message,
    );

    expect(delivered).toBe(1);
    expect(vi.mocked(repo.deleteByEndpoint).mock.calls.map(([, endpoint]) => endpoint)).toEqual([
      "https://push.example/1",
      "https://push.example/2",
    ]);
  });

  it("nativní token maže při neregistrovaném tokenu, ne při výpadku FCM", async () => {
    fcmSend.mockImplementation(async (msg: { token: string }) => {
      if (msg.token.endsWith("/1")) {
        throw Object.assign(new Error("x"), {
          code: "messaging/registration-token-not-registered",
        });
      }
      if (msg.token.endsWith("/2")) {
        throw Object.assign(new Error("x"), { code: "messaging/server-unavailable" });
      }
      return "id";
    });
    const repo = makeRepo();

    const delivered = await new PushDispatcher(repo, loadWebPush, loadMessaging).send(
      [makeSub(0, "android"), makeSub(1, "android"), makeSub(2, "ios")],
      message,
    );

    expect(delivered).toBe(1);
    expect(repo.deleteByEndpoint).toHaveBeenCalledTimes(1);
    expect(repo.deleteByEndpoint).toHaveBeenCalledWith("user-1", "https://push.example/1");
  });

  it("nativní doručení, které neodpoví, skončí timeoutem a subscription zůstane", async () => {
    vi.useFakeTimers();
    fcmSend.mockReturnValue(new Promise(() => {}));
    const repo = makeRepo();

    const pending = new PushDispatcher(repo, loadWebPush, loadMessaging).send(
      [makeSub(0, "android")],
      message,
    );
    await vi.advanceTimersByTimeAsync(PUSH_TIMEOUT_MS + 1);

    expect(await pending).toBe(0);
    expect(repo.deleteByEndpoint).not.toHaveBeenCalled();
  });

  it("selhání mazání mrtvé subscription neshodí zbytek dávky", async () => {
    sendNotification.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith("/0")) throw Object.assign(new Error("gone"), { statusCode: 410 });
    });
    const repo = makeRepo();
    vi.mocked(repo.deleteByEndpoint).mockRejectedValue(new Error("db down"));

    const delivered = await new PushDispatcher(repo, loadWebPush, loadMessaging).send(
      [makeSub(0), makeSub(1)],
      message,
    );

    expect(delivered).toBe(1);
  });
});
