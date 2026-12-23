import {
  isLiveStripeSubscription,
  type StripeSubscriptionSnapshot,
  type Subscription,
} from "../entities/subscription";
import type { ISubscriptionRepository } from "../repositories/subscription.repository";

const earlier = (a: Date, b: Date) => (a < b ? a : b);

export class SubscriptionService {
  constructor(
    private readonly subscriptionRepo: ISubscriptionRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Premium is on while the user's latest paid period ends in the future. Every row's
   * `currentPeriodEnd` means "paid until", so the status of the row doesn't matter.
   */
  async isPremium(userId: string): Promise<boolean> {
    const sub = await this.subscriptionRepo.findCurrentByUser(userId);
    return !!sub && sub.currentPeriodEnd > this.now();
  }

  /** The row that says until when Premium is paid (also after it ran out). */
  async getSubscription(userId: string): Promise<Subscription | undefined> {
    return this.subscriptionRepo.findCurrentByUser(userId);
  }

  /** The subscription Stripe still bills, if the user has one from before prepaid periods. */
  async getStripeSubscription(userId: string): Promise<Subscription | undefined> {
    const now = this.now();
    const subs = await this.subscriptionRepo.findStripeByUser(userId);
    return subs.find((sub) => isLiveStripeSubscription(sub, now));
  }

  /**
   * Stores what a Stripe event says about a subscription. Safe to call again with the same
   * event; an event older than the stored state is ignored.
   */
  async applyStripeSubscription(snapshot: StripeSubscriptionSnapshot): Promise<void> {
    const existing = await this.subscriptionRepo.findByStripeSubscriptionId(
      snapshot.stripeSubscriptionId,
    );
    const userId = existing?.userId ?? snapshot.userId;
    if (!userId) return;
    if (existing?.stripeEventAt && snapshot.eventAt < existing.stripeEventAt) return;

    await this.subscriptionRepo.upsertStripe({
      userId,
      stripeSubscriptionId: snapshot.stripeSubscriptionId,
      stripeCustomerId: snapshot.stripeCustomerId ?? existing?.stripeCustomerId ?? null,
      plan:
        snapshot.interval === "year"
          ? "yearly"
          : snapshot.interval === "month"
            ? "monthly"
            : (existing?.plan ?? "monthly"),
      currentPeriodStart: snapshot.periodStart,
      stripeEventAt: snapshot.eventAt,
      ...this.mapStripeState(snapshot, existing),
    });
  }

  /** Stripe's status → ours, and until when the subscription is actually paid. */
  private mapStripeState(
    snapshot: StripeSubscriptionSnapshot,
    existing: Subscription | undefined,
  ): Pick<Subscription, "status" | "cancelAtPeriodEnd" | "currentPeriodEnd"> {
    // Without a stored row nothing was paid before the period this event describes
    const paidUntil = existing?.currentPeriodEnd ?? snapshot.periodStart;

    switch (snapshot.status) {
      case "active":
      case "trialing":
        // "Cancel at period end" keeps the paid period – and the customer portal – to its end
        return {
          status: "active",
          cancelAtPeriodEnd: snapshot.cancelAtPeriodEnd,
          currentPeriodEnd: snapshot.periodEnd,
        };
      case "canceled":
        return {
          status: "canceled",
          cancelAtPeriodEnd: false,
          currentPeriodEnd: earlier(
            existing?.currentPeriodEnd ?? snapshot.periodEnd,
            snapshot.endedAt ?? this.now(),
          ),
        };
      case "incomplete_expired":
        return { status: "expired", cancelAtPeriodEnd: false, currentPeriodEnd: paidUntil };
      default:
        // past_due, unpaid, incomplete, paused: Stripe already moved to the next period,
        // which nobody paid for – the paid time stays where it was.
        return {
          status: "past_due",
          cancelAtPeriodEnd: snapshot.cancelAtPeriodEnd,
          currentPeriodEnd: earlier(paidUntil, snapshot.periodEnd),
        };
    }
  }
}
