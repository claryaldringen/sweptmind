import { describe, it, expect, vi } from "vitest";
import { PushNotificationSender } from "../push-notification-sender";
import { buildShareMessage } from "../share-messages";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { USER_LOCALES } from "@/domain/entities/user";
import type { IPushSubscriptionRepository } from "@/domain/repositories/push-subscription.repository";
import type { ShareNotification } from "@/domain/ports/notification-sender";

function makeSender(locale: string | null, subscriptions: unknown[] = [{ id: "sub-1" }]) {
  const pushSubRepo = {
    findAllByUser: vi.fn().mockResolvedValue(subscriptions),
  } as unknown as IPushSubscriptionRepository;
  const dispatcher = { send: vi.fn().mockResolvedValue(undefined) };
  const userLocales = { getLocale: vi.fn().mockResolvedValue(locale) };
  const sender = new PushNotificationSender(pushSubRepo, dispatcher, userLocales);
  return { sender, dispatcher, userLocales };
}

describe("PushNotificationSender", () => {
  it("pošle notifikaci o sdílení v jazyce příjemce", async () => {
    const { sender, dispatcher, userLocales } = makeSender("de");

    await sender.send("user-2", { type: "task_shared", taskId: "task-2", taskTitle: "Brot" });

    expect(userLocales.getLocale).toHaveBeenCalledWith("user-2");
    expect(dispatcher.send).toHaveBeenCalledWith(
      [{ id: "sub-1" }],
      expect.objectContaining({
        title: "Neue geteilte Aufgabe",
        body: "Eine Aufgabe wurde mit dir geteilt: „Brot“",
        url: "/context?task=task-2",
        tag: "share:task-2",
      }),
    );
  });

  it("bez známého jazyka píše česky (stejně jako připomínky)", async () => {
    const { sender, dispatcher } = makeSender(null);

    await sender.send("user-1", { type: "invite_accepted", userName: "Jana" });

    expect(dispatcher.send).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        title: "Pozvánka přijata",
        body: "Jana přijal(a) tvou pozvánku k propojení",
        url: "/context",
      }),
    );
  });

  it("bez odběrů se na jazyk ani neptá", async () => {
    const { sender, dispatcher, userLocales } = makeSender("en", []);

    await sender.send("user-1", { type: "invite_accepted", userName: null });

    expect(userLocales.getLocale).not.toHaveBeenCalled();
    expect(dispatcher.send).not.toHaveBeenCalled();
  });
});

describe("buildShareMessage", () => {
  const notifications: ShareNotification[] = [
    { type: "task_shared", taskId: "t", taskTitle: "Nákup" },
    { type: "shared_field_changed", taskId: "t", taskTitle: "Nákup" },
    { type: "owner_completed", taskId: "t", taskTitle: "Nákup" },
    { type: "owner_deleted", taskId: "t", taskTitle: "Nákup" },
    { type: "invite_accepted", userName: "Jana" },
  ];

  it.each(USER_LOCALES)(
    "%s: každá událost má vyplněný text bez zbylých zástupných znaků",
    (locale) => {
      for (const notification of notifications) {
        const { title, body } = buildShareMessage(notification, dictionaries[locale]);
        expect(title).not.toBe("");
        expect(body).not.toMatch(/\{\w+\}/);
        expect(body).toContain(notification.type === "invite_accepted" ? "Jana" : "Nákup");
      }
    },
  );

  it("neznámé jméno nahradí slovem „někdo“ v daném jazyce", () => {
    const { body } = buildShareMessage(
      { type: "invite_accepted", userName: null },
      dictionaries.en,
    );
    expect(body).toBe("Someone accepted your invite to connect");
  });

  it("texty se mezi jazyky liší (nejsou napevno anglicky)", () => {
    const en = buildShareMessage(notifications[0], dictionaries.en);
    const cs = buildShareMessage(notifications[0], dictionaries.cs);
    expect(cs.title).not.toBe(en.title);
  });
});
