import type { StripeSubscriptionSnapshot } from "../entities/subscription";

/** The webhook body doesn't carry a valid Stripe signature. */
export class InvalidStripeSignatureError extends Error {
  constructor() {
    super("Invalid Stripe signature");
    this.name = "InvalidStripeSignatureError";
  }
}

/**
 * Stripe, for the subscriptions sold before payments moved to Účtárna. No new ones are
 * created; the existing ones keep renewing until their owners cancel them.
 */
export interface IPaymentGateway {
  createCustomerPortalSession(stripeCustomerId: string, returnUrl: string): Promise<string>;
  /** Cancels immediately, without proration; an already canceled subscription is a no-op. */
  cancelSubscription(stripeSubscriptionId: string): Promise<void>;
  /**
   * Verifies a webhook and returns the subscription it is about – null for events that
   * don't concern a subscription. Throws InvalidStripeSignatureError.
   */
  readSubscriptionEvent(
    body: string,
    signature: string,
  ): Promise<StripeSubscriptionSnapshot | null>;
}
