import type Stripe from "stripe";
import { InvalidStripeSignatureError, type IPaymentGateway } from "@/domain/ports/payment-gateway";
import type { StripeSubscriptionSnapshot } from "@/domain/entities/subscription";

const idOf = (value: string | { id: string } | null | undefined): string | null =>
  !value ? null : typeof value === "string" ? value : value.id;

const fromUnix = (seconds: number) => new Date(seconds * 1000);

/** Stripe subscriptions sold before payments moved to Účtárna – no new ones are created. */
export class StripePaymentGateway implements IPaymentGateway {
  private client: Stripe | null = null;

  constructor(
    private readonly secretKey: string,
    private readonly webhookSecret: string,
  ) {}

  async createCustomerPortalSession(stripeCustomerId: string, returnUrl: string): Promise<string> {
    const stripe = await this.stripe();
    const session = await stripe.billingPortal.sessions.create({
      customer: stripeCustomerId,
      return_url: returnUrl,
    });
    return session.url;
  }

  async cancelSubscription(stripeSubscriptionId: string): Promise<void> {
    const stripe = await this.stripe();
    try {
      await stripe.subscriptions.cancel(stripeSubscriptionId);
    } catch (err) {
      // Already canceled or deleted in Stripe — nothing left to charge
      if ((err as { code?: string }).code === "resource_missing") return;
      throw err;
    }
  }

  async readSubscriptionEvent(
    body: string,
    signature: string,
  ): Promise<StripeSubscriptionSnapshot | null> {
    const stripe = await this.stripe();
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(body, signature, this.webhookSecret);
    } catch {
      throw new InvalidStripeSignatureError();
    }
    const eventAt = fromUnix(event.created);

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        const subscriptionId = idOf(session.subscription);
        if (!subscriptionId) return null;
        // The session only names the subscription; its state is read fresh
        const subscription = await stripe.subscriptions.retrieve(subscriptionId);
        return {
          ...snapshotOf(subscription, eventAt),
          userId: session.metadata?.userId ?? null,
          stripeCustomerId: idOf(session.customer) ?? idOf(subscription.customer),
        };
      }
      case "invoice.paid": {
        const subscriptionId = idOf(event.data.object.parent?.subscription_details?.subscription);
        if (!subscriptionId) return null;
        return snapshotOf(await stripe.subscriptions.retrieve(subscriptionId), eventAt);
      }
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        return snapshotOf(event.data.object, eventAt);
      default:
        return null;
    }
  }

  private async stripe(): Promise<Stripe> {
    if (!this.client) {
      const { default: StripeClient } = await import("stripe");
      this.client = new StripeClient(this.secretKey);
    }
    return this.client;
  }
}

function snapshotOf(subscription: Stripe.Subscription, eventAt: Date): StripeSubscriptionSnapshot {
  const item = subscription.items.data[0];
  const interval = item?.price?.recurring?.interval;
  return {
    stripeSubscriptionId: subscription.id,
    stripeCustomerId: idOf(subscription.customer),
    userId: subscription.metadata?.userId ?? null,
    status: subscription.status,
    cancelAtPeriodEnd: subscription.cancel_at_period_end || subscription.cancel_at !== null,
    periodStart: fromUnix(item?.current_period_start ?? subscription.start_date),
    periodEnd: fromUnix(item?.current_period_end ?? subscription.start_date),
    endedAt: subscription.ended_at ? fromUnix(subscription.ended_at) : null,
    interval: interval === "year" || interval === "month" ? interval : null,
    eventAt,
  };
}
