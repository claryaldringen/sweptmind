import type { PaymentRequest, PaymentRequestKind } from "../entities/payment-request";
import { isLiveStripeSubscription, type PremiumPlan } from "../entities/subscription";
import type { IPaymentGateway } from "../ports/payment-gateway";
import type {
  IPaymentRequestGateway,
  RemotePaymentRequest,
} from "../ports/payment-request-gateway";
import type {
  IPaymentRequestRepository,
  IPremiumLedger,
} from "../repositories/payment-request.repository";
import type { ISubscriptionRepository } from "../repositories/subscription.repository";

/** One prepaid period of Premium, in CZK. */
export const PRICES_CZK = { monthly: 49, yearly: 490 } as const;

/** How long a Premium payment request can be paid. */
const PAYMENT_WINDOW_DAYS = 14;

const PLAN_DESCRIPTIONS: Record<PremiumPlan, string> = {
  monthly: "SweptMind Premium – 1 měsíc",
  yearly: "SweptMind Premium – 1 rok",
};

/** Účtárna isn't configured, so nothing can be bought or donated. */
export class PaymentsUnavailableError extends Error {
  constructor() {
    super("Payments are not available");
    this.name = "PaymentsUnavailableError";
  }
}

/** No such payment request, or it belongs to someone else. */
export class PaymentRequestNotFoundError extends Error {
  constructor() {
    super("Payment request not found");
    this.name = "PaymentRequestNotFoundError";
  }
}

/** What looking at a payment request in Účtárna led to. */
export type ApplyOutcome =
  /** Premium was extended by this payment. */
  | "credited"
  | "already_credited"
  /** Refunded in full – the time it added is taken back (or was never added). */
  | "refunded"
  | "pending"
  /** Expired or cancelled without a payment. */
  | "closed"
  /** Stripe test mode – no real money, nothing granted. */
  | "test_payment"
  | "donation"
  /** Not a request of ours, or its user is gone. */
  | "ignored";

export interface PaymentCheckResult {
  request: PaymentRequest;
  /** Seconds until another check is worth it; 0 = any time. */
  retryAfterSeconds: number;
}

/** The plan's period after `start`; the last days of a month don't spill into the next one. */
export function addPlanPeriod(start: Date, plan: PremiumPlan): Date {
  const months = plan === "yearly" ? 12 : 1;
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

const premiumReference = (plan: PremiumPlan, userId: string, id: string) =>
  `premium:${plan}:${userId}:${id}`;

/** The user and plan a Premium reference was created for. */
function parsePremiumReference(reference: string): { userId: string; plan: PremiumPlan } | null {
  const match = /^premium:(monthly|yearly):(.+):[0-9a-f-]{36}$/i.exec(reference);
  return match ? { plan: match[1] as PremiumPlan, userId: match[2] } : null;
}

const toAmount = (czk: number) => `${czk}.00`;

/**
 * One-off payments through Účtárna: prepaid Premium periods and donations. Účtárna assigns
 * the variable symbol, watches the bank account and Stripe, and says when a request is paid.
 */
export class PaymentService {
  constructor(
    private readonly gateway: IPaymentRequestGateway | null,
    private readonly requestRepo: IPaymentRequestRepository,
    private readonly subscriptionRepo: ISubscriptionRepository,
    private readonly stripeGateway: IPaymentGateway,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  isPurchaseAvailable(): boolean {
    return this.gateway !== null;
  }

  /**
   * Starts buying one period of Premium. The request of the same plan that is still waiting
   * for its payment is reused; choosing the other plan cancels it.
   */
  async startPremiumPurchase(
    userId: string,
    plan: PremiumPlan,
    baseUrl: string,
  ): Promise<PaymentRequest> {
    const gateway = this.requireGateway();

    const pending = await this.getPendingPremiumRequest(userId);
    if (pending?.plan === plan) return pending;
    if (pending) await this.cancel(pending);

    const id = this.newId();
    const now = this.now();
    const remote = await gateway.create({
      reference: premiumReference(plan, userId, id),
      kind: "payment",
      amount: toAmount(PRICES_CZK[plan]),
      description: PLAN_DESCRIPTIONS[plan],
      expiresAt: new Date(now.getTime() + PAYMENT_WINDOW_DAYS * 86_400_000),
      returnUrl: `${baseUrl}/settings?payment=${id}`,
      // The least Účtárna needs to tell whose payment it is – no email, no name
      metadata: { userId, plan },
    });
    return this.store(id, userId, "premium", plan, remote);
  }

  /** The Premium request the user has yet to pay, if any. */
  async getPendingPremiumRequest(userId: string): Promise<PaymentRequest | null> {
    if (!this.gateway) return null;
    const now = this.now();
    let latest: PaymentRequest | null = null;
    for (const request of await this.requestRepo.findPending(userId, "premium")) {
      if (request.expiresAt && request.expiresAt <= now) {
        // Účtárna still accepts a late payment, and the webhook then credits it
        await this.requestRepo.updateStatus(request.id, "expired");
      } else {
        latest = request;
      }
    }
    return latest;
  }

  /** "Verify payment": makes Účtárna look at the bank right now and applies what it found. */
  async checkRequest(userId: string, id: string): Promise<PaymentCheckResult> {
    const gateway = this.requireGateway();
    const request = await this.findOwned(userId, id);

    const check = await gateway.check(request.remoteId);
    if (!check) throw new PaymentRequestNotFoundError();
    await this.applyRemote(check.request);

    const current = (await this.requestRepo.findById(id)) ?? request;
    return {
      request: current,
      retryAfterSeconds: current.status === "pending" ? Math.max(0, check.retryAfterSeconds) : 0,
    };
  }

  async cancelRequest(userId: string, id: string): Promise<void> {
    this.requireGateway();
    const request = await this.findOwned(userId, id);
    if (request.status === "pending") await this.cancel(request);
  }

  /** Account deletion: nothing of the user's is left waiting for a payment. */
  async cancelAllForUser(userId: string): Promise<void> {
    if (!this.gateway) return;
    for (const request of await this.requestRepo.findPending(userId)) {
      await this.cancel(request);
    }
  }

  /**
   * Brings SweptMind in line with a payment request in Účtárna – the one place where a
   * payment turns into Premium. The webhook and "verify payment" both end up here. The
   * state is always read from Účtárna itself, never taken from the caller, and calling
   * this again for the same request changes nothing.
   */
  async applyPaidRequest(remoteId: string): Promise<ApplyOutcome> {
    const remote = await this.requireGateway().get(remoteId);
    if (!remote) return "ignored";
    return this.applyRemote(remote);
  }

  /**
   * The donation request to show: the user's own, or with null the one shared by the public
   * landing page. A paid one is replaced by a fresh one. Donations grant nothing.
   */
  async getDonationRequest(userId: string | null): Promise<PaymentRequest | null> {
    if (!this.gateway) return null;
    const [pending] = await this.requestRepo.findPending(userId, "donation");
    if (pending) return pending;

    const id = this.newId();
    const remote = await this.gateway.create({
      // Nothing about the donor leaves SweptMind
      reference: `donation:${id}`,
      kind: "donation",
      amount: null,
      description: "Dar SweptMind",
      expiresAt: null,
      returnUrl: null,
      metadata: {},
    });
    return this.store(id, userId, "donation", null, remote);
  }

  /** PNG of the payment QR code – of the viewer's own request or of a public donation. */
  async getQrCode(viewerUserId: string | null, id: string): Promise<Uint8Array | null> {
    if (!this.gateway) return null;
    const request = await this.requestRepo.findById(id);
    if (!request) return null;
    if (request.userId !== null && request.userId !== viewerUserId) return null;
    return this.gateway.fetchQrCode(request.remoteId);
  }

  /** Stripe's customer portal for a subscription from before prepaid periods. */
  async createCustomerPortalSession(userId: string, baseUrl: string): Promise<string> {
    const now = this.now();
    const subs = (await this.subscriptionRepo.findStripeByUser(userId)).filter(
      (sub) => sub.stripeCustomerId,
    );
    const sub = subs.find((s) => isLiveStripeSubscription(s, now)) ?? subs[0];
    if (!sub?.stripeCustomerId) {
      throw new Error("No Stripe subscription found");
    }
    return this.stripeGateway.createCustomerPortalSession(
      sub.stripeCustomerId,
      `${baseUrl}/settings`,
    );
  }

  private requireGateway(): IPaymentRequestGateway {
    if (!this.gateway) throw new PaymentsUnavailableError();
    return this.gateway;
  }

  private async findOwned(userId: string, id: string): Promise<PaymentRequest> {
    const request = await this.requestRepo.findById(id);
    if (!request || request.userId !== userId) throw new PaymentRequestNotFoundError();
    return request;
  }

  private store(
    id: string,
    userId: string | null,
    kind: PaymentRequestKind,
    plan: PremiumPlan | null,
    remote: RemotePaymentRequest,
  ): Promise<PaymentRequest> {
    return this.requestRepo.create({
      id,
      userId,
      kind,
      plan,
      reference: remote.reference,
      remoteId: remote.id,
      amount: remote.amount,
      currency: remote.currency,
      variableSymbol: remote.variableSymbol,
      account: remote.payment.account,
      iban: remote.payment.iban,
      cardUrl: remote.payment.cardUrl,
      expiresAt: remote.expiresAt,
    });
  }

  /** Cancels in Účtárna; a request that got paid in the meantime is credited instead. */
  private async cancel(request: PaymentRequest): Promise<void> {
    const remote = await this.requireGateway().cancel(request.remoteId);
    if (remote) {
      await this.applyRemote(remote);
    } else {
      await this.requestRepo.updateStatus(request.id, "cancelled");
    }
  }

  private async applyRemote(remote: RemotePaymentRequest): Promise<ApplyOutcome> {
    const local = await this.requestRepo.findByRemoteId(remote.id);

    if (remote.kind === "donation" || local?.kind === "donation") {
      // A donation grants nothing; a paid one only makes room for the next
      if (local && local.status !== remote.status) {
        await this.requestRepo.updateStatus(local.id, remote.status, remote.paidAt);
      }
      return "donation";
    }

    const target =
      local?.userId && local.plan
        ? { userId: local.userId, plan: local.plan }
        : parsePremiumReference(remote.reference);
    if (!target) return "ignored";

    if (remote.status === "pending") return "pending";

    if (remote.status !== "paid") {
      if (local?.status === "pending") {
        await this.requestRepo.updateStatus(local.id, remote.status);
      }
      return "closed";
    }

    if (remote.payer?.test) {
      console.warn("[payments] test payment ignored:", remote.id);
      return "test_payment";
    }

    const paid = Number(remote.paidAmount ?? remote.amount ?? 0);
    const refunded = Number(remote.refundedAmount);
    const outcome = await this.requestRepo.withUserLock(target.userId, (ledger) =>
      refunded > 0 && refunded >= paid
        ? this.takeBack(ledger, remote)
        : this.credit(ledger, remote, target.plan),
    );
    return outcome ?? "ignored";
  }

  /** Adds the plan's period after whatever the user already has paid. */
  private async credit(
    ledger: IPremiumLedger,
    remote: RemotePaymentRequest,
    plan: PremiumPlan,
  ): Promise<ApplyOutcome> {
    const now = this.now();
    const paidAt = remote.paidAt ?? now;

    if (await ledger.findCredit(remote.id)) {
      await ledger.setRequestStatus(remote.id, "paid", paidAt);
      return "already_credited";
    }

    // Paying before the current period runs out loses nothing
    const paidUntil = await ledger.latestPeriodEnd();
    const start = paidUntil && paidUntil > now ? paidUntil : now;
    const end = addPlanPeriod(start, plan);

    const recorded = await ledger.insertCredit({
      paymentRequestId: remote.id,
      plan,
      amount: remote.paidAmount ?? remote.amount ?? toAmount(PRICES_CZK[plan]),
      currency: remote.paidCurrency ?? remote.currency,
      transactionId: remote.payer?.transactionId ?? null,
      periodStart: start,
      periodEnd: end,
    });
    if (!recorded) return "already_credited";

    const prepaid = await ledger.findPrepaid();
    const running = prepaid && prepaid.currentPeriodEnd > now;
    await ledger.savePrepaid({ plan, start: running ? prepaid.currentPeriodStart : start, end });
    await ledger.setRequestStatus(remote.id, "paid", paidAt);
    return "credited";
  }

  /** A fully refunded payment gives back the time it added. */
  private async takeBack(
    ledger: IPremiumLedger,
    remote: RemotePaymentRequest,
  ): Promise<ApplyOutcome> {
    const credit = await ledger.findCredit(remote.id);
    if (credit && !credit.refundedAt) {
      const prepaid = await ledger.findPrepaid();
      if (prepaid) {
        const added = credit.periodEnd.getTime() - credit.periodStart.getTime();
        await ledger.savePrepaid({
          plan: prepaid.plan,
          start: prepaid.currentPeriodStart,
          end: new Date(prepaid.currentPeriodEnd.getTime() - added),
        });
      }
      await ledger.markCreditRefunded(credit.id, this.now());
    }
    await ledger.setRequestStatus(remote.id, "refunded", remote.paidAt);
    return "refunded";
  }
}
