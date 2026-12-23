import { and, desc, eq, isNotNull, isNull, lte, or } from "drizzle-orm";
import type { Database } from "@/server/db";
import * as schema from "@/server/db/schema";
import type { ISubscriptionRepository } from "@/domain/repositories/subscription.repository";
import type { Subscription, StripeSubscriptionState } from "@/domain/entities/subscription";

// Latest paid-until first; the remaining columns only make the order total
const BY_PERIOD_END = [
  desc(schema.subscriptions.currentPeriodEnd),
  desc(schema.subscriptions.createdAt),
  desc(schema.subscriptions.id),
];

export class DrizzleSubscriptionRepository implements ISubscriptionRepository {
  constructor(private readonly db: Database) {}

  async findCurrentByUser(userId: string): Promise<Subscription | undefined> {
    return this.db.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.userId, userId),
      orderBy: BY_PERIOD_END,
    });
  }

  async findStripeByUser(userId: string): Promise<Subscription[]> {
    return this.db.query.subscriptions.findMany({
      where: and(
        eq(schema.subscriptions.userId, userId),
        isNotNull(schema.subscriptions.stripeSubscriptionId),
      ),
      orderBy: BY_PERIOD_END,
    });
  }

  async findByStripeSubscriptionId(subscriptionId: string): Promise<Subscription | undefined> {
    return this.db.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.stripeSubscriptionId, subscriptionId),
    });
  }

  async upsertStripe(state: StripeSubscriptionState): Promise<void> {
    await this.db
      .insert(schema.subscriptions)
      .values({ ...state, paymentMethod: "stripe" })
      .onConflictDoUpdate({
        target: schema.subscriptions.stripeSubscriptionId,
        // Everything but the owner, who never changes
        set: {
          stripeCustomerId: state.stripeCustomerId,
          status: state.status,
          plan: state.plan,
          cancelAtPeriodEnd: state.cancelAtPeriodEnd,
          currentPeriodStart: state.currentPeriodStart,
          currentPeriodEnd: state.currentPeriodEnd,
          stripeEventAt: state.stripeEventAt,
        },
        // Two deliveries racing each other: the older event doesn't overwrite the newer
        setWhere: or(
          isNull(schema.subscriptions.stripeEventAt),
          lte(schema.subscriptions.stripeEventAt, state.stripeEventAt),
        ),
      });
  }
}
