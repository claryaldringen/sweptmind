import { describe, it, expect, vi, beforeEach } from "vitest";
import { SubscriptionService } from "../subscription.service";
import type { ISubscriptionRepository } from "../../repositories/subscription.repository";
import type { Subscription, StripeSubscriptionSnapshot } from "../../entities/subscription";

const NOW = new Date("2026-06-15T12:00:00Z");

function makeSubscription(overrides: Partial<Subscription> = {}): Subscription {
  return {
    id: "sub-1",
    userId: "user-1",
    status: "active",
    plan: "monthly",
    paymentMethod: "stripe",
    stripeCustomerId: "cus_1",
    stripeSubscriptionId: "sub_1",
    cancelAtPeriodEnd: false,
    stripeEventAt: null,
    currentPeriodStart: new Date("2026-06-01T00:00:00Z"),
    currentPeriodEnd: new Date("2026-07-01T00:00:00Z"),
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makeSnapshot(
  overrides: Partial<StripeSubscriptionSnapshot> = {},
): StripeSubscriptionSnapshot {
  return {
    stripeSubscriptionId: "sub_1",
    stripeCustomerId: "cus_1",
    userId: null,
    status: "active",
    cancelAtPeriodEnd: false,
    periodStart: new Date("2026-07-01T00:00:00Z"),
    periodEnd: new Date("2026-08-01T00:00:00Z"),
    endedAt: null,
    interval: "month",
    eventAt: new Date("2026-06-15T11:59:00Z"),
    ...overrides,
  };
}

function makeSubRepo(overrides: Partial<ISubscriptionRepository> = {}): ISubscriptionRepository {
  return {
    findCurrentByUser: vi.fn().mockResolvedValue(undefined),
    findStripeByUser: vi.fn().mockResolvedValue([]),
    findByStripeSubscriptionId: vi.fn().mockResolvedValue(undefined),
    upsertStripe: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("SubscriptionService", () => {
  let subRepo: ISubscriptionRepository;
  let service: SubscriptionService;

  beforeEach(() => {
    subRepo = makeSubRepo();
    service = new SubscriptionService(subRepo, () => NOW);
  });

  describe("isPremium", () => {
    it("je true, když poslední zaplacené období končí v budoucnu", async () => {
      vi.mocked(subRepo.findCurrentByUser).mockResolvedValue(makeSubscription());

      expect(await service.isPremium("user-1")).toBe(true);
      expect(subRepo.findCurrentByUser).toHaveBeenCalledWith("user-1");
    });

    it("je false bez jakéhokoli předplatného", async () => {
      expect(await service.isPremium("user-1")).toBe(false);
    });

    it("je false, když zaplacené období už skončilo", async () => {
      vi.mocked(subRepo.findCurrentByUser).mockResolvedValue(
        makeSubscription({ currentPeriodEnd: new Date("2026-06-15T11:59:59Z") }),
      );

      expect(await service.isPremium("user-1")).toBe(false);
    });

    it("nezávisí na stavu řádku – zrušené předplatné platí do konce zaplaceného období", async () => {
      vi.mocked(subRepo.findCurrentByUser).mockResolvedValue(
        makeSubscription({ status: "canceled" }),
      );

      expect(await service.isPremium("user-1")).toBe(true);
    });
  });

  describe("getSubscription", () => {
    it("vrátí řádek s nejpozdějším koncem období", async () => {
      const sub = makeSubscription();
      vi.mocked(subRepo.findCurrentByUser).mockResolvedValue(sub);

      expect(await service.getSubscription("user-1")).toBe(sub);
    });
  });

  describe("getStripeSubscription", () => {
    it("vrátí běžící předplatné ve Stripe a přeskočí ukončená", async () => {
      const ended = makeSubscription({
        id: "old",
        status: "expired",
        currentPeriodEnd: new Date("2026-08-01T00:00:00Z"),
      });
      const live = makeSubscription({ id: "live", status: "past_due" });
      vi.mocked(subRepo.findStripeByUser).mockResolvedValue([ended, live]);

      expect(await service.getStripeSubscription("user-1")).toBe(live);
    });

    it("bere i starý řádek „canceled“, dokud mu běží zaplacené období", async () => {
      const legacy = makeSubscription({ status: "canceled" });
      vi.mocked(subRepo.findStripeByUser).mockResolvedValue([legacy]);

      expect(await service.getStripeSubscription("user-1")).toBe(legacy);
    });

    it("vrátí undefined, když žádné neběží", async () => {
      vi.mocked(subRepo.findStripeByUser).mockResolvedValue([
        makeSubscription({
          status: "canceled",
          currentPeriodEnd: new Date("2026-06-01T00:00:00Z"),
        }),
      ]);

      expect(await service.getStripeSubscription("user-1")).toBeUndefined();
    });
  });

  describe("applyStripeSubscription", () => {
    it("založí předplatné z dokončeného checkoutu", async () => {
      await service.applyStripeSubscription(
        makeSnapshot({
          userId: "user-1",
          interval: "year",
          periodEnd: new Date("2027-06-15T00:00:00Z"),
        }),
      );

      expect(subRepo.upsertStripe).toHaveBeenCalledWith({
        userId: "user-1",
        stripeSubscriptionId: "sub_1",
        stripeCustomerId: "cus_1",
        status: "active",
        plan: "yearly",
        cancelAtPeriodEnd: false,
        currentPeriodStart: new Date("2026-07-01T00:00:00Z"),
        currentPeriodEnd: new Date("2027-06-15T00:00:00Z"),
        stripeEventAt: new Date("2026-06-15T11:59:00Z"),
      });
    });

    it("znovu doručený checkout jen přepíše tentýž řádek", async () => {
      vi.mocked(subRepo.findByStripeSubscriptionId).mockResolvedValue(makeSubscription());

      await service.applyStripeSubscription(makeSnapshot({ userId: "user-1" }));

      expect(subRepo.upsertStripe).toHaveBeenCalledTimes(1);
      expect(vi.mocked(subRepo.upsertStripe).mock.calls[0][0]).toMatchObject({
        userId: "user-1",
        stripeSubscriptionId: "sub_1",
      });
    });

    it("po obnovení posune zaplacené období", async () => {
      vi.mocked(subRepo.findByStripeSubscriptionId).mockResolvedValue(makeSubscription());

      await service.applyStripeSubscription(makeSnapshot());

      expect(vi.mocked(subRepo.upsertStripe).mock.calls[0][0]).toMatchObject({
        userId: "user-1",
        status: "active",
        plan: "monthly",
        currentPeriodEnd: new Date("2026-08-01T00:00:00Z"),
      });
    });

    it("zrušení ke konci období nechá Premium do konce období", async () => {
      vi.mocked(subRepo.findByStripeSubscriptionId).mockResolvedValue(makeSubscription());

      await service.applyStripeSubscription(
        makeSnapshot({
          cancelAtPeriodEnd: true,
          periodStart: new Date("2026-06-01T00:00:00Z"),
          periodEnd: new Date("2026-07-01T00:00:00Z"),
        }),
      );

      expect(vi.mocked(subRepo.upsertStripe).mock.calls[0][0]).toMatchObject({
        status: "active",
        cancelAtPeriodEnd: true,
        currentPeriodEnd: new Date("2026-07-01T00:00:00Z"),
      });
    });

    it.each(["past_due", "unpaid", "incomplete", "paused"])(
      "nezaplacené obnovení (%s) období neprodlouží",
      async (status) => {
        vi.mocked(subRepo.findByStripeSubscriptionId).mockResolvedValue(makeSubscription());

        await service.applyStripeSubscription(makeSnapshot({ status }));

        expect(vi.mocked(subRepo.upsertStripe).mock.calls[0][0]).toMatchObject({
          status: "past_due",
          currentPeriodEnd: new Date("2026-07-01T00:00:00Z"),
        });
      },
    );

    it("nezaplacené nové předplatné nedá nic", async () => {
      await service.applyStripeSubscription(
        makeSnapshot({ userId: "user-1", status: "incomplete" }),
      );

      expect(vi.mocked(subRepo.upsertStripe).mock.calls[0][0]).toMatchObject({
        status: "past_due",
        currentPeriodEnd: new Date("2026-07-01T00:00:00Z"), // = periodStart
      });
    });

    it("okamžité ukončení zkrátí zaplacené období na čas ukončení", async () => {
      vi.mocked(subRepo.findByStripeSubscriptionId).mockResolvedValue(makeSubscription());

      await service.applyStripeSubscription(
        makeSnapshot({ status: "canceled", endedAt: new Date("2026-06-15T11:00:00Z") }),
      );

      expect(vi.mocked(subRepo.upsertStripe).mock.calls[0][0]).toMatchObject({
        status: "canceled",
        cancelAtPeriodEnd: false,
        currentPeriodEnd: new Date("2026-06-15T11:00:00Z"),
      });
    });

    it("ukončení po doběhnutí období zaplacený čas nezkracuje", async () => {
      vi.mocked(subRepo.findByStripeSubscriptionId).mockResolvedValue(
        makeSubscription({ cancelAtPeriodEnd: true }),
      );

      await service.applyStripeSubscription(
        makeSnapshot({
          status: "canceled",
          periodStart: new Date("2026-06-01T00:00:00Z"),
          periodEnd: new Date("2026-07-01T00:00:00Z"),
          endedAt: new Date("2026-07-01T00:00:05Z"),
        }),
      );

      expect(vi.mocked(subRepo.upsertStripe).mock.calls[0][0]).toMatchObject({
        status: "canceled",
        currentPeriodEnd: new Date("2026-07-01T00:00:00Z"),
      });
    });

    it("předplatné, které se nepodařilo zaplatit včas, označí jako expired", async () => {
      vi.mocked(subRepo.findByStripeSubscriptionId).mockResolvedValue(makeSubscription());

      await service.applyStripeSubscription(makeSnapshot({ status: "incomplete_expired" }));

      expect(vi.mocked(subRepo.upsertStripe).mock.calls[0][0]).toMatchObject({ status: "expired" });
    });

    it("ignoruje událost starší než uložený stav", async () => {
      vi.mocked(subRepo.findByStripeSubscriptionId).mockResolvedValue(
        makeSubscription({ stripeEventAt: new Date("2026-06-15T12:00:00Z") }),
      );

      await service.applyStripeSubscription(makeSnapshot({ status: "canceled" }));

      expect(subRepo.upsertStripe).not.toHaveBeenCalled();
    });

    it("ignoruje neznámé předplatné bez uživatele", async () => {
      await service.applyStripeSubscription(makeSnapshot());

      expect(subRepo.upsertStripe).not.toHaveBeenCalled();
    });
  });
});
