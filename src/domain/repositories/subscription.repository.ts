import type { Subscription, StripeSubscriptionState } from "../entities/subscription";

export interface ISubscriptionRepository {
  /**
   * The user's row with the latest `currentPeriodEnd` (newest row on a tie) – the one that
   * says until when Premium is paid, whatever its status.
   */
  findCurrentByUser(userId: string): Promise<Subscription | undefined>;
  /** Every Stripe subscription the user ever had, newest period end first. */
  findStripeByUser(userId: string): Promise<Subscription[]>;
  findByStripeSubscriptionId(subscriptionId: string): Promise<Subscription | undefined>;
  /**
   * Inserts or updates the row of a Stripe subscription. A row that already holds a newer
   * event (`stripeEventAt`) is left alone.
   */
  upsertStripe(state: StripeSubscriptionState): Promise<void>;
}
