import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  PaymentService,
  PaymentsUnavailableError,
  PaymentRequestNotFoundError,
  PRICES_CZK,
  addPlanPeriod,
} from "../payment.service";
import type {
  IPaymentRequestGateway,
  RemotePaymentRequest,
} from "../../ports/payment-request-gateway";
import type { IPaymentGateway } from "../../ports/payment-gateway";
import type {
  IPaymentRequestRepository,
  IPremiumLedger,
} from "../../repositories/payment-request.repository";
import type { ISubscriptionRepository } from "../../repositories/subscription.repository";
import type { PaymentCredit, PaymentRequest } from "../../entities/payment-request";
import type { Subscription } from "../../entities/subscription";

const NOW = new Date("2026-06-15T12:00:00Z");
const USER = "7b0e6a3c-0d5f-4a52-9a53-0c1f6f6f0001";

function makeSubscription(overrides: Partial<Subscription> = {}): Subscription {
  return {
    id: "sub-1",
    userId: USER,
    status: "active",
    plan: "monthly",
    paymentMethod: "prepaid",
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    cancelAtPeriodEnd: false,
    stripeEventAt: null,
    currentPeriodStart: new Date("2026-06-01T00:00:00Z"),
    currentPeriodEnd: new Date("2026-07-01T00:00:00Z"),
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** In-memory stand-in for the database, including the per-user lock. */
class FakeStore implements IPaymentRequestRepository {
  requests: PaymentRequest[] = [];
  credits: PaymentCredit[] = [];
  subscriptions: Subscription[] = [];
  users = new Set([USER]);
  private locks = new Map<string, Promise<unknown>>();

  async create(input: Parameters<IPaymentRequestRepository["create"]>[0]) {
    const request: PaymentRequest = {
      ...input,
      status: "pending",
      paidAt: null,
      createdAt: new Date(NOW.getTime() + this.requests.length),
      updatedAt: NOW,
    };
    this.requests.push(request);
    return request;
  }
  async findById(id: string) {
    return this.requests.find((r) => r.id === id);
  }
  async findByRemoteId(remoteId: string) {
    return this.requests.find((r) => r.remoteId === remoteId);
  }
  async findPending(userId: string | null, kind?: PaymentRequest["kind"]) {
    return this.requests.filter(
      (r) => r.userId === userId && r.status === "pending" && (!kind || r.kind === kind),
    );
  }
  async updateStatus(id: string, status: PaymentRequest["status"], paidAt?: Date | null) {
    const request = this.requests.find((r) => r.id === id);
    if (request) Object.assign(request, { status, paidAt: paidAt ?? request.paidAt });
  }
  async withUserLock<T>(userId: string, work: (ledger: IPremiumLedger) => Promise<T>) {
    const previous = this.locks.get(userId) ?? Promise.resolve();
    const run = previous.then(async () => {
      if (!this.users.has(userId)) return null;
      return work(this.ledger(userId));
    });
    this.locks.set(
      userId,
      run.catch(() => undefined),
    );
    return run;
  }
  private ledger(userId: string): IPremiumLedger {
    return {
      findCredit: async (id) => this.credits.find((c) => c.paymentRequestId === id),
      insertCredit: async (input) => {
        // A tick in between, so that an unlocked implementation would interleave
        await Promise.resolve();
        if (this.credits.some((c) => c.paymentRequestId === input.paymentRequestId)) return false;
        this.credits.push({
          ...input,
          id: `credit-${this.credits.length + 1}`,
          userId,
          refundedAt: null,
          createdAt: NOW,
        });
        return true;
      },
      markCreditRefunded: async (id, at) => {
        const credit = this.credits.find((c) => c.id === id);
        if (credit) credit.refundedAt = at;
      },
      latestPeriodEnd: async () => {
        const ends = this.subscriptions
          .filter((s) => s.userId === userId)
          .map((s) => s.currentPeriodEnd.getTime());
        return ends.length ? new Date(Math.max(...ends)) : null;
      },
      findPrepaid: async () =>
        this.subscriptions.find((s) => s.userId === userId && s.paymentMethod === "prepaid"),
      savePrepaid: async ({ plan, start, end }) => {
        const prepaid = this.subscriptions.find(
          (s) => s.userId === userId && s.paymentMethod === "prepaid",
        );
        if (prepaid) {
          Object.assign(prepaid, { plan, currentPeriodStart: start, currentPeriodEnd: end });
        } else {
          this.subscriptions.push(
            makeSubscription({
              id: "prepaid",
              userId,
              plan,
              currentPeriodStart: start,
              currentPeriodEnd: end,
            }),
          );
        }
      },
      setRequestStatus: async (remoteId, status, paidAt) => {
        const request = this.requests.find((r) => r.remoteId === remoteId);
        if (request) Object.assign(request, { status, paidAt: paidAt ?? request.paidAt });
      },
    };
  }
  prepaidEnd(): Date | undefined {
    return this.subscriptions.find((s) => s.paymentMethod === "prepaid")?.currentPeriodEnd;
  }
}

/** In-memory Účtárna. */
class FakeUctarna implements IPaymentRequestGateway {
  remote = new Map<string, RemotePaymentRequest>();
  retryAfterSeconds = 0;
  create = vi.fn(async (input: Parameters<IPaymentRequestGateway["create"]>[0]) => {
    const existing = [...this.remote.values()].find((r) => r.reference === input.reference);
    if (existing) return existing;
    const n = this.remote.size + 1;
    const request: RemotePaymentRequest = {
      id: `remote-${n}`,
      reference: input.reference,
      kind: input.kind,
      status: "pending",
      amount: input.amount,
      currency: "CZK",
      variableSymbol: `15${String(n).padStart(8, "0")}`,
      expiresAt: input.expiresAt,
      paidAt: null,
      paidAmount: null,
      paidCurrency: null,
      refundedAmount: "0.00",
      payer: null,
      payment: {
        account: "2000000001/2010",
        iban: "CZ0020100000002000000001",
        cardUrl: input.amount ? `https://uctarna.test/platba/remote-${n}/karta` : null,
      },
    };
    this.remote.set(request.id, request);
    return request;
  });
  get = vi.fn(async (id: string) => this.remote.get(id) ?? null);
  check = vi.fn(async (id: string) => {
    const request = this.remote.get(id);
    return request ? { request, retryAfterSeconds: this.retryAfterSeconds } : null;
  });
  cancel = vi.fn(async (id: string) => {
    const request = this.remote.get(id);
    if (!request) return null;
    if (request.status !== "paid") request.status = "cancelled";
    return request;
  });
  fetchQrCode = vi.fn(async (id: string) =>
    this.remote.has(id) ? new Uint8Array([1, 2, 3]) : null,
  );

  pay(id: string, overrides: Partial<RemotePaymentRequest> = {}) {
    const request = this.remote.get(id)!;
    Object.assign(request, {
      status: "paid",
      paidAt: NOW,
      paidAmount: request.amount ?? "100.00",
      paidCurrency: "CZK",
      payer: { method: "bank", transactionId: `fio:${id}`, test: false },
      ...overrides,
    });
  }
}

describe("PaymentService", () => {
  let store: FakeStore;
  let uctarna: FakeUctarna;
  let subscriptionRepo: Pick<ISubscriptionRepository, "findStripeByUser">;
  let stripe: Pick<IPaymentGateway, "createCustomerPortalSession">;
  let service: PaymentService;
  let ids: number;

  const build = (gateway: IPaymentRequestGateway | null) =>
    new PaymentService(
      gateway,
      store,
      subscriptionRepo as ISubscriptionRepository,
      stripe as IPaymentGateway,
      () => NOW,
      () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
    );

  beforeEach(() => {
    ids = 0;
    store = new FakeStore();
    uctarna = new FakeUctarna();
    subscriptionRepo = { findStripeByUser: vi.fn().mockResolvedValue([]) };
    stripe = {
      createCustomerPortalSession: vi.fn().mockResolvedValue("https://stripe.test/portal"),
    };
    service = build(uctarna);
  });

  describe("bez nastavené Účtárny", () => {
    beforeEach(() => {
      service = build(null);
    });

    it("nákup není dostupný a nic nespadne", async () => {
      expect(service.isPurchaseAvailable()).toBe(false);
      await expect(
        service.startPremiumPurchase(USER, "monthly", "https://app.test"),
      ).rejects.toBeInstanceOf(PaymentsUnavailableError);
      expect(await service.getDonationRequest(USER)).toBeNull();
      expect(await service.getPendingPremiumRequest(USER)).toBeNull();
    });
  });

  describe("startPremiumPurchase", () => {
    it("založí požadavek na cenu tarifu a uloží ho", async () => {
      const request = await service.startPremiumPurchase(USER, "yearly", "https://app.test");

      expect(uctarna.create).toHaveBeenCalledTimes(1);
      const sent = uctarna.create.mock.calls[0][0];
      expect(sent).toMatchObject({
        kind: "payment",
        amount: `${PRICES_CZK.yearly}.00`,
        reference: `premium:yearly:${USER}:${request.id}`,
        returnUrl: `https://app.test/settings?payment=${request.id}`,
        metadata: { userId: USER, plan: "yearly" },
      });
      // 14 days to pay
      expect(sent.expiresAt).toEqual(new Date("2026-06-29T12:00:00Z"));
      expect(request).toMatchObject({
        userId: USER,
        kind: "premium",
        plan: "yearly",
        status: "pending",
        amount: "490.00",
        variableSymbol: "1500000001",
        account: "2000000001/2010",
        cardUrl: "https://uctarna.test/platba/remote-1/karta",
      });
      expect(store.requests).toHaveLength(1);
    });

    it("neposílá Účtárně e-mail ani jméno", async () => {
      await service.startPremiumPurchase(USER, "monthly", "https://app.test");

      expect(Object.keys(uctarna.create.mock.calls[0][0].metadata).sort()).toEqual([
        "plan",
        "userId",
      ]);
    });

    it("vrátí rozdělaný požadavek téhož tarifu místo nového", async () => {
      const first = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      const second = await service.startPremiumPurchase(USER, "monthly", "https://app.test");

      expect(second.id).toBe(first.id);
      expect(uctarna.create).toHaveBeenCalledTimes(1);
    });

    it("při změně tarifu starý požadavek zruší", async () => {
      const first = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      const second = await service.startPremiumPurchase(USER, "yearly", "https://app.test");

      expect(second.id).not.toBe(first.id);
      expect(uctarna.cancel).toHaveBeenCalledWith(first.remoteId);
      expect(store.requests.find((r) => r.id === first.id)?.status).toBe("cancelled");
      expect((await service.getPendingPremiumRequest(USER))?.id).toBe(second.id);
    });

    it("když se starý požadavek mezitím zaplatil, připíše ho a nezruší", async () => {
      const first = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.pay(first.remoteId);

      await service.startPremiumPurchase(USER, "yearly", "https://app.test");

      expect(store.requests.find((r) => r.id === first.id)?.status).toBe("paid");
      expect(store.credits).toHaveLength(1);
    });
  });

  describe("getPendingPremiumRequest", () => {
    it("propadlý požadavek už nenabízí", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      store.requests[0].expiresAt = new Date("2026-06-15T11:00:00Z");

      expect(await service.getPendingPremiumRequest(USER)).toBeNull();
      expect(store.requests.find((r) => r.id === request.id)?.status).toBe("expired");
    });
  });

  describe("applyPaidRequest", () => {
    it("zaplacený měsíc připíše od teď", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.pay(request.remoteId);

      expect(await service.applyPaidRequest(request.remoteId)).toBe("credited");

      expect(store.prepaidEnd()).toEqual(new Date("2026-07-15T12:00:00Z"));
      expect(store.credits[0]).toMatchObject({
        userId: USER,
        paymentRequestId: request.remoteId,
        plan: "monthly",
        amount: "49.00",
        transactionId: `fio:${request.remoteId}`,
        periodStart: NOW,
        periodEnd: new Date("2026-07-15T12:00:00Z"),
      });
      expect(store.requests[0]).toMatchObject({ status: "paid", paidAt: NOW });
    });

    it("stav si vždy přečte z Účtárny", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");

      // Someone claims it is paid, Účtárna says it is not
      expect(await service.applyPaidRequest(request.remoteId)).toBe("pending");
      expect(uctarna.get).toHaveBeenCalledWith(request.remoteId);
      expect(store.credits).toHaveLength(0);
    });

    it("tutéž platbu připíše jen jednou", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.pay(request.remoteId);

      await service.applyPaidRequest(request.remoteId);
      expect(await service.applyPaidRequest(request.remoteId)).toBe("already_credited");

      expect(store.credits).toHaveLength(1);
      expect(store.prepaidEnd()).toEqual(new Date("2026-07-15T12:00:00Z"));
    });

    it("souběžný webhook a ověření připíšou jen jednou", async () => {
      const request = await service.startPremiumPurchase(USER, "yearly", "https://app.test");
      uctarna.pay(request.remoteId);

      const outcomes = await Promise.all([
        service.applyPaidRequest(request.remoteId),
        service.applyPaidRequest(request.remoteId),
        service.checkRequest(USER, request.id),
      ]);

      expect(outcomes.filter((o) => o === "credited").length).toBeLessThanOrEqual(1);
      expect(store.credits).toHaveLength(1);
      expect(store.prepaidEnd()).toEqual(new Date("2027-06-15T12:00:00Z"));
    });

    it("platba předem navazuje na konec zaplaceného období", async () => {
      store.subscriptions.push(makeSubscription({ id: "prepaid" }));
      const request = await service.startPremiumPurchase(USER, "yearly", "https://app.test");
      uctarna.pay(request.remoteId);

      await service.applyPaidRequest(request.remoteId);

      expect(store.prepaidEnd()).toEqual(new Date("2027-07-01T00:00:00Z"));
      // The running period keeps its start
      expect(store.subscriptions[0].currentPeriodStart).toEqual(new Date("2026-06-01T00:00:00Z"));
      expect(store.credits[0]).toMatchObject({
        periodStart: new Date("2026-07-01T00:00:00Z"),
        periodEnd: new Date("2027-07-01T00:00:00Z"),
      });
    });

    it("navazuje i na období zaplacené přes Stripe", async () => {
      store.subscriptions.push(
        makeSubscription({
          paymentMethod: "stripe",
          stripeSubscriptionId: "sub_1",
          currentPeriodEnd: new Date("2026-08-10T00:00:00Z"),
        }),
      );
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.pay(request.remoteId);

      await service.applyPaidRequest(request.remoteId);

      expect(store.prepaidEnd()).toEqual(new Date("2026-09-10T00:00:00Z"));
      expect(store.subscriptions).toHaveLength(2);
    });

    it("po vypršení začíná nové období od teď", async () => {
      store.subscriptions.push(
        makeSubscription({
          id: "prepaid",
          currentPeriodStart: new Date("2026-01-01T00:00:00Z"),
          currentPeriodEnd: new Date("2026-02-01T00:00:00Z"),
        }),
      );
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.pay(request.remoteId);

      await service.applyPaidRequest(request.remoteId);

      expect(store.subscriptions[0]).toMatchObject({
        currentPeriodStart: NOW,
        currentPeriodEnd: new Date("2026-07-15T12:00:00Z"),
      });
    });

    it("za testovací platbu kartou nic nedá", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.pay(request.remoteId, {
        payer: { method: "card", transactionId: "stripe:pi_test", test: true },
      });

      expect(await service.applyPaidRequest(request.remoteId)).toBe("test_payment");

      expect(store.credits).toHaveLength(0);
      expect(store.subscriptions).toHaveLength(0);
      expect(store.requests[0].status).toBe("pending");
    });

    it("propadlý a zrušený požadavek jen označí", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.remote.get(request.remoteId)!.status = "expired";

      expect(await service.applyPaidRequest(request.remoteId)).toBe("closed");

      expect(store.requests[0].status).toBe("expired");
      expect(store.credits).toHaveLength(0);
    });

    it("připíše i platbu, která dorazila po vypršení požadavku", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      store.requests[0].status = "expired";
      uctarna.pay(request.remoteId);

      expect(await service.applyPaidRequest(request.remoteId)).toBe("credited");
      expect(store.requests[0].status).toBe("paid");
    });

    it("vrácená platba vezme zpět období, které přidala", async () => {
      const first = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.pay(first.remoteId, {
        payer: { method: "card", transactionId: "stripe:pi_1", test: false },
      });
      await service.applyPaidRequest(first.remoteId);
      const second = await service.startPremiumPurchase(USER, "yearly", "https://app.test");
      uctarna.pay(second.remoteId);
      await service.applyPaidRequest(second.remoteId);
      expect(store.prepaidEnd()).toEqual(new Date("2027-07-15T12:00:00Z"));

      uctarna.remote.get(first.remoteId)!.refundedAmount = "49.00";
      expect(await service.applyPaidRequest(first.remoteId)).toBe("refunded");

      // Only the refunded month goes, the year paid later stays
      expect(store.prepaidEnd()).toEqual(new Date("2027-06-15T12:00:00Z"));
      expect(store.credits[0].refundedAt).toEqual(NOW);
      expect(store.requests.find((r) => r.id === first.id)?.status).toBe("refunded");
    });

    it("znovu doručená vratka nebere nic podruhé", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.pay(request.remoteId);
      await service.applyPaidRequest(request.remoteId);
      uctarna.remote.get(request.remoteId)!.refundedAmount = "49.00";

      await service.applyPaidRequest(request.remoteId);
      await service.applyPaidRequest(request.remoteId);

      expect(store.prepaidEnd()).toEqual(NOW);
    });

    it("vrácená platba, která se nestihla připsat, nedá nic", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.pay(request.remoteId, { refundedAmount: "49.00" });

      expect(await service.applyPaidRequest(request.remoteId)).toBe("refunded");

      expect(store.credits).toHaveLength(0);
      expect(store.subscriptions).toHaveLength(0);
      expect(store.requests[0].status).toBe("refunded");
    });

    it("částečná vratka Premium nebere", async () => {
      const request = await service.startPremiumPurchase(USER, "yearly", "https://app.test");
      uctarna.pay(request.remoteId, { refundedAmount: "100.00" });

      expect(await service.applyPaidRequest(request.remoteId)).toBe("credited");
    });

    it("zaplacený dar nic nepřipíše", async () => {
      const donation = (await service.getDonationRequest(USER))!;
      uctarna.pay(donation.remoteId, { paidAmount: "500.00" });

      expect(await service.applyPaidRequest(donation.remoteId)).toBe("donation");

      expect(store.credits).toHaveLength(0);
      expect(store.subscriptions).toHaveLength(0);
      expect(store.requests[0].status).toBe("paid");
    });

    it("bez uloženého požadavku pozná uživatele a tarif z reference", async () => {
      const request = await service.startPremiumPurchase(USER, "yearly", "https://app.test");
      store.requests = [];
      uctarna.pay(request.remoteId);

      expect(await service.applyPaidRequest(request.remoteId)).toBe("credited");
      expect(store.credits[0]).toMatchObject({ userId: USER, plan: "yearly" });
    });

    it("neznámý požadavek ignoruje", async () => {
      expect(await service.applyPaidRequest("nope")).toBe("ignored");
    });

    it("platbu smazaného uživatele ignoruje", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.pay(request.remoteId);
      store.users.clear();

      expect(await service.applyPaidRequest(request.remoteId)).toBe("ignored");
      expect(store.credits).toHaveLength(0);
    });
  });

  describe("checkRequest", () => {
    it("vrátí stav a za jak dlouho má smysl ověřit znovu", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.retryAfterSeconds = 23;

      const result = await service.checkRequest(USER, request.id);

      expect(uctarna.check).toHaveBeenCalledWith(request.remoteId);
      expect(result.retryAfterSeconds).toBe(23);
      expect(result.request.status).toBe("pending");
    });

    it("zaplacený požadavek rovnou připíše", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      uctarna.pay(request.remoteId);

      const result = await service.checkRequest(USER, request.id);

      expect(result.request.status).toBe("paid");
      expect(result.retryAfterSeconds).toBe(0);
      expect(store.credits).toHaveLength(1);
    });

    it("cizí požadavek ověřit nejde", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");

      await expect(service.checkRequest("someone-else", request.id)).rejects.toBeInstanceOf(
        PaymentRequestNotFoundError,
      );
      expect(uctarna.check).not.toHaveBeenCalled();
    });
  });

  describe("cancelRequest", () => {
    it("zruší vlastní rozdělaný požadavek", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");

      await service.cancelRequest(USER, request.id);

      expect(uctarna.cancel).toHaveBeenCalledWith(request.remoteId);
      expect(store.requests[0].status).toBe("cancelled");
    });

    it("cizí požadavek zrušit nejde", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");

      await expect(service.cancelRequest("someone-else", request.id)).rejects.toBeInstanceOf(
        PaymentRequestNotFoundError,
      );
      expect(uctarna.cancel).not.toHaveBeenCalled();
    });
  });

  describe("cancelAllForUser", () => {
    it("zruší všechny rozdělané požadavky uživatele", async () => {
      await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      await service.getDonationRequest(USER);

      await service.cancelAllForUser(USER);

      expect(uctarna.cancel).toHaveBeenCalledTimes(2);
      expect(store.requests.every((r) => r.status === "cancelled")).toBe(true);
    });
  });

  describe("getDonationRequest", () => {
    it("založí dar bez částky a bez údajů o uživateli", async () => {
      const donation = (await service.getDonationRequest(USER))!;

      const sent = uctarna.create.mock.calls[0][0];
      expect(sent).toMatchObject({ kind: "donation", amount: null, expiresAt: null, metadata: {} });
      expect(sent.reference).toBe(`donation:${donation.id}`);
      expect(donation).toMatchObject({ userId: USER, kind: "donation", plan: null, amount: null });
    });

    it("nezaplacený dar použije znovu", async () => {
      const first = await service.getDonationRequest(USER);
      const second = await service.getDonationRequest(USER);

      expect(second?.id).toBe(first?.id);
      expect(uctarna.create).toHaveBeenCalledTimes(1);
    });

    it("po zaplacení založí nový", async () => {
      const first = (await service.getDonationRequest(null))!;
      uctarna.pay(first.remoteId);
      await service.applyPaidRequest(first.remoteId);

      const second = await service.getDonationRequest(null);

      expect(second?.id).not.toBe(first.id);
      expect(second?.userId).toBeNull();
    });

    it("veřejný dar a dar uživatele jsou oddělené", async () => {
      const mine = await service.getDonationRequest(USER);
      const shared = await service.getDonationRequest(null);

      expect(shared?.id).not.toBe(mine?.id);
    });
  });

  describe("getQrCode", () => {
    it("vydá QR vlastního požadavku a veřejného daru", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");
      const shared = (await service.getDonationRequest(null))!;

      expect(await service.getQrCode(USER, request.id)).toEqual(new Uint8Array([1, 2, 3]));
      expect(await service.getQrCode(null, shared.id)).toEqual(new Uint8Array([1, 2, 3]));
    });

    it("cizí QR nevydá", async () => {
      const request = await service.startPremiumPurchase(USER, "monthly", "https://app.test");

      expect(await service.getQrCode("someone-else", request.id)).toBeNull();
      expect(await service.getQrCode(null, request.id)).toBeNull();
      expect(uctarna.fetchQrCode).not.toHaveBeenCalled();
    });
  });

  describe("createCustomerPortalSession", () => {
    it("otevře portál běžícího předplatného ve Stripe", async () => {
      vi.mocked(subscriptionRepo.findStripeByUser).mockResolvedValue([
        makeSubscription({
          paymentMethod: "stripe",
          stripeSubscriptionId: "sub_1",
          stripeCustomerId: "cus_1",
          cancelAtPeriodEnd: true,
        }),
      ]);

      const url = await service.createCustomerPortalSession(USER, "https://app.test");

      expect(url).toBe("https://stripe.test/portal");
      expect(stripe.createCustomerPortalSession).toHaveBeenCalledWith(
        "cus_1",
        "https://app.test/settings",
      );
    });

    it("bez předplatného ve Stripe selže", async () => {
      await expect(service.createCustomerPortalSession(USER, "https://app.test")).rejects.toThrow(
        "No Stripe subscription found",
      );
    });
  });
});

describe("addPlanPeriod", () => {
  it("přidá měsíc nebo rok", () => {
    expect(addPlanPeriod(new Date("2026-06-15T12:00:00Z"), "monthly")).toEqual(
      new Date("2026-07-15T12:00:00Z"),
    );
    expect(addPlanPeriod(new Date("2026-06-15T12:00:00Z"), "yearly")).toEqual(
      new Date("2027-06-15T12:00:00Z"),
    );
  });

  it("na konci měsíce nepřeteče do dalšího", () => {
    expect(addPlanPeriod(new Date("2027-01-31T10:00:00Z"), "monthly")).toEqual(
      new Date("2027-02-28T10:00:00Z"),
    );
    expect(addPlanPeriod(new Date("2028-02-29T10:00:00Z"), "yearly")).toEqual(
      new Date("2029-02-28T10:00:00Z"),
    );
  });
});
