import type { Messaging } from "firebase-admin/messaging";
import type { PushSubscription } from "@/domain/entities/push-subscription";
import type { IPushSubscriptionRepository } from "@/domain/repositories/push-subscription.repository";

export interface PushMessage {
  title: string;
  body: string;
  /** App path opened when the notification is tapped */
  url: string;
  /** Notifications with the same tag replace each other */
  tag?: string;
}

/** Android notification channel created by the app (src/hooks/use-native-push.ts) */
export const ANDROID_CHANNEL_ID = "reminders";

/** Deliveries in flight at once — one slow push service must not hold up the rest. */
export const PUSH_CONCURRENCY = 5;

/** Time limit of one delivery; the job runs every minute and must not pile up. */
export const PUSH_TIMEOUT_MS = 10_000;

/**
 * Web push statuses that mean the subscription itself is dead: 404/410 = expired or
 * unsubscribed, 403 = signed for other VAPID keys than ours (it can never be delivered).
 * 400, 413, 429 and 5xx say something about this request or the service, not the subscription.
 */
const GONE_WEB_STATUS = new Set([403, 404, 410]);

/**
 * FCM codes that mean the token is dead. The Admin SDK maps both UNREGISTERED and NOT_FOUND
 * to the first one. Deliberately missing: "messaging/mismatched-credential" (also returned
 * when our own service account lacks permission — pruning on it would wipe every device
 * after a bad deploy) and "messaging/invalid-argument" (also what a bad payload returns).
 */
const GONE_FCM_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
]);

type FcmClient = Pick<Messaging, "send">;
type WebPushClient = Pick<typeof import("web-push"), "setVapidDetails" | "sendNotification">;

/**
 * Delivers a message to web (VAPID) and native (FCM/APNs via Firebase Admin) subscriptions
 * and removes subscriptions the push service reports as gone.
 */
export class PushDispatcher {
  private webpush: WebPushClient | null = null;
  private messaging: FcmClient | null = null;

  constructor(
    private readonly pushSubRepo: IPushSubscriptionRepository,
    /** Loaders of the two transports; replaced in tests. */
    private readonly loadWebPush: () => Promise<WebPushClient> = () => import("web-push"),
    private readonly loadMessaging: () => Promise<FcmClient> = async () =>
      // Throws when FIREBASE_SERVICE_ACCOUNT is missing — logged per failed delivery
      (await import("@/lib/firebase-admin")).getFirebaseMessaging(),
  ) {}

  /** Returns the number of subscriptions the message was delivered to. */
  async send(subscriptions: PushSubscription[], message: PushMessage): Promise<number> {
    let delivered = 0;
    for (let i = 0; i < subscriptions.length; i += PUSH_CONCURRENCY) {
      const chunk = subscriptions.slice(i, i + PUSH_CONCURRENCY);
      const results = await Promise.allSettled(chunk.map((sub) => this.deliver(sub, message)));
      for (const result of results) {
        if (result.status === "fulfilled" && result.value) delivered++;
      }
    }
    return delivered;
  }

  /** True when delivered. Never rejects on a delivery failure — it prunes or logs. */
  private async deliver(sub: PushSubscription, message: PushMessage): Promise<boolean> {
    try {
      if (sub.platform === "web") await this.sendWeb(sub, message);
      else await withTimeout(this.sendNative(sub, message), PUSH_TIMEOUT_MS);
      return true;
    } catch (error) {
      if (isGone(error)) {
        try {
          await this.pushSubRepo.deleteByEndpoint(sub.userId, sub.endpoint);
        } catch (deleteError) {
          console.error("[push] removing a dead subscription failed:", describeError(deleteError));
        }
      } else {
        console.error(`[push] ${sub.platform} delivery failed:`, describeError(error));
      }
      return false;
    }
  }

  private async sendWeb(sub: PushSubscription, message: PushMessage): Promise<void> {
    const webpush = await this.getWebPush();
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(message),
      { timeout: PUSH_TIMEOUT_MS },
    );
  }

  private async sendNative(sub: PushSubscription, message: PushMessage): Promise<void> {
    const messaging = await this.getMessaging();
    await messaging.send({
      token: sub.endpoint,
      notification: { title: message.title, body: message.body },
      data: { url: message.url },
      android: {
        priority: "high",
        notification: {
          channelId: ANDROID_CHANNEL_ID,
          ...(message.tag ? { tag: message.tag } : {}),
        },
      },
    });
  }

  private async getWebPush() {
    if (!this.webpush) {
      if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
        throw new Error("VAPID keys not configured");
      }
      const webpush = await this.loadWebPush();
      webpush.setVapidDetails(
        "mailto:noreply@sweptmind.com",
        process.env.VAPID_PUBLIC_KEY,
        process.env.VAPID_PRIVATE_KEY,
      );
      this.webpush = webpush;
    }
    return this.webpush;
  }

  private async getMessaging(): Promise<FcmClient> {
    this.messaging ??= await this.loadMessaging();
    return this.messaging;
  }
}

/**
 * Permanent failure of the subscription (as opposed to a failed request). Timeouts,
 * network errors, throttling and server errors are transient: the subscription stays.
 */
export function isGone(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { statusCode?: unknown; code?: unknown };
  if (typeof err.statusCode === "number" && GONE_WEB_STATUS.has(err.statusCode)) return true;
  return typeof err.code === "string" && GONE_FCM_CODES.has(err.code);
}

/** Firebase Admin has no per-call time limit; this stops waiting (the call is abandoned). */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
