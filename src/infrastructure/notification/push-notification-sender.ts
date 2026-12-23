import type { INotificationSender, ShareNotification } from "@/domain/ports/notification-sender";
import type { IPushSubscriptionRepository } from "@/domain/repositories/push-subscription.repository";
import { normalizeLocale } from "@/domain/services/task-notifications";
import { dictionaries } from "@/lib/i18n/dictionaries";
import type { PushDispatcher } from "./push-dispatcher";
import { buildShareMessage } from "./share-messages";

/** Where the recipient's language comes from (`users.locale`, reported by their client). */
export interface UserLocaleSource {
  getLocale(userId: string): Promise<string | null>;
}

export class PushNotificationSender implements INotificationSender {
  constructor(
    private readonly pushSubRepo: IPushSubscriptionRepository,
    private readonly dispatcher: Pick<PushDispatcher, "send">,
    private readonly userLocales: UserLocaleSource,
  ) {}

  async send(userId: string, notification: ShareNotification): Promise<void> {
    const subscriptions = await this.pushSubRepo.findAllByUser(userId);
    if (subscriptions.length === 0) return;

    // Same rule as task reminders: the recipient's language, Czech when unknown.
    const locale = normalizeLocale(await this.userLocales.getLocale(userId));
    const { title, body } = buildShareMessage(notification, dictionaries[locale]);
    const taskId = "taskId" in notification ? notification.taskId : undefined;

    await this.dispatcher.send(subscriptions, {
      title,
      body,
      url: taskId ? `/context?task=${taskId}` : "/context",
      ...(taskId ? { tag: `share:${taskId}` } : {}),
    });
  }
}
