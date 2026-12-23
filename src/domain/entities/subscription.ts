export type PremiumPlan = "monthly" | "yearly";

export interface Subscription {
  id: string;
  userId: string;
  /**
   * Informational – what decides Premium is `currentPeriodEnd` alone.
   * "canceled" = ended in Stripe (rows written before 2026-12 used it for "ends with the period").
   */
  status: "active" | "canceled" | "past_due" | "expired";
  plan: PremiumPlan;
  /** "prepaid": one-off payments through Účtárna; "bank_transfer": history from before. */
  paymentMethod: "stripe" | "bank_transfer" | "prepaid";
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  cancelAtPeriodEnd: boolean;
  stripeEventAt: Date | null;
  currentPeriodStart: Date;
  /** Paid until. */
  currentPeriodEnd: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** State of a Stripe subscription to store; keyed by `stripeSubscriptionId`. */
export interface StripeSubscriptionState {
  userId: string;
  stripeSubscriptionId: string;
  stripeCustomerId: string | null;
  status: Subscription["status"];
  plan: PremiumPlan;
  cancelAtPeriodEnd: boolean;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  stripeEventAt: Date;
}

/** A Stripe subscription as an event reported it, before mapping to our statuses. */
export interface StripeSubscriptionSnapshot {
  stripeSubscriptionId: string;
  stripeCustomerId: string | null;
  /** From the checkout session's metadata; later events don't carry it. */
  userId: string | null;
  /** Stripe's status: active, trialing, past_due, unpaid, canceled, incomplete, … */
  status: string;
  cancelAtPeriodEnd: boolean;
  periodStart: Date;
  periodEnd: Date;
  endedAt: Date | null;
  interval: "month" | "year" | null;
  /** When Stripe created the event. */
  eventAt: Date;
}

/** Still billed by Stripe (or was, before the cancellation takes effect) – has a customer portal. */
export function isLiveStripeSubscription(sub: Subscription, now: Date): boolean {
  if (!sub.stripeSubscriptionId) return false;
  if (sub.status === "active" || sub.status === "past_due") return true;
  // Rows from before cancelAtPeriodEnd existed: "canceled" with paid time left
  return sub.status === "canceled" && sub.currentPeriodEnd > now;
}

/** The subscription stops at the period end instead of renewing. */
export function endsWithPeriod(sub: Subscription, now: Date): boolean {
  return sub.cancelAtPeriodEnd || (sub.status === "canceled" && sub.currentPeriodEnd > now);
}
