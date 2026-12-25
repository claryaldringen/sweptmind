import {
  boolean,
  index,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { users } from "./auth";

export const subscriptionStatusEnum = pgEnum("subscription_status", [
  "active",
  "canceled",
  "past_due",
  "expired",
]);

export const subscriptionPlanEnum = pgEnum("subscription_plan", ["monthly", "yearly"]);

// "prepaid" = one row per user, extended by one-off payments through Účtárna;
// "bank_transfer" rows are the pre-Účtárna history and are no longer written.
export const paymentMethodEnum = pgEnum("payment_method", ["stripe", "bank_transfer", "prepaid"]);

export const paymentRequestKindEnum = pgEnum("payment_request_kind", ["premium", "donation"]);

export const paymentRequestStatusEnum = pgEnum("payment_request_status", [
  "pending",
  "paid",
  "expired",
  "cancelled",
  "refunded",
]);

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: subscriptionStatusEnum("status").notNull().default("active"),
    plan: subscriptionPlanEnum("plan").notNull(),
    paymentMethod: paymentMethodEnum("payment_method").notNull(),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    /** Stripe only: the subscription stays until the period end and then stops. */
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    /** Stripe only: time of the newest event applied, so older ones are ignored. */
    stripeEventAt: timestamp("stripe_event_at", { withTimezone: true }),
    currentPeriodStart: timestamp("current_period_start", {
      withTimezone: true,
    }).notNull(),
    /** Always "paid until" – Premium is on while the latest one of a user is in the future. */
    currentPeriodEnd: timestamp("current_period_end", {
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  },
  (table) => [
    index("subscriptions_user_id_idx").on(table.userId),
    index("subscriptions_stripe_customer_id_idx").on(table.stripeCustomerId),
    uniqueIndex("subscriptions_stripe_subscription_id_key").on(table.stripeSubscriptionId),
  ],
);

/** History of the bank transfers matched before payments moved to Účtárna; read-only. */
export const bankPayments = pgTable(
  "bank_payments",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
    currency: text("currency").notNull().default("CZK"),
    variableSymbol: text("variable_symbol").notNull(),
    fioTransactionId: text("fio_transaction_id").notNull().unique(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("bank_payments_user_id_idx").on(table.userId),
    index("bank_payments_variable_symbol_idx").on(table.variableSymbol),
    index("bank_payments_fio_transaction_id_idx").on(table.fioTransactionId),
  ],
);

/** Payment requests created in Účtárna (Premium purchases and donations). */
export const paymentRequests = pgTable(
  "payment_requests",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    /** null = the shared donation request of the public landing page. */
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    kind: paymentRequestKindEnum("kind").notNull(),
    plan: subscriptionPlanEnum("plan"),
    reference: text("reference").notNull().unique(),
    /** Id of the request in Účtárna. */
    remoteId: text("remote_id").notNull().unique(),
    status: paymentRequestStatusEnum("status").notNull().default("pending"),
    amount: numeric("amount", { precision: 10, scale: 2 }),
    currency: text("currency").notNull().default("CZK"),
    variableSymbol: text("variable_symbol").notNull(),
    account: text("account").notNull(),
    iban: text("iban").notNull(),
    cardUrl: text("card_url"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  },
  (table) => [
    index("payment_requests_user_kind_status_idx").on(table.userId, table.kind, table.status),
  ],
);

/**
 * One row per credited payment. The unique payment_request_id is what makes crediting
 * happen exactly once; period_start/period_end is the time that payment added.
 */
export const paymentCredits = pgTable(
  "payment_credits",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Id of the request in Účtárna. */
    paymentRequestId: text("payment_request_id").notNull().unique(),
    plan: subscriptionPlanEnum("plan").notNull(),
    amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
    currency: text("currency").notNull().default("CZK"),
    transactionId: text("transaction_id"),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("payment_credits_user_id_idx").on(table.userId)],
);
