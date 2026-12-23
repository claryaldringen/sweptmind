import { builder } from "../builder";
import { SubscriptionRef } from "./refs";
import { endsWithPeriod } from "@/domain/entities/subscription";
import type { PaymentRequest } from "@/domain/entities/payment-request";
import { PRICES_CZK, type PaymentCheckResult } from "@/domain/services/payment.service";

const baseUrl = () => (process.env.AUTH_URL ?? "").replace(/\/+$/, "");

function toPlan(value: string): "monthly" | "yearly" {
  if (value !== "monthly" && value !== "yearly") throw new Error("Unknown plan");
  return value;
}

export const SubscriptionType = SubscriptionRef.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    status: t.exposeString("status"),
    plan: t.exposeString("plan"),
    paymentMethod: t.exposeString("paymentMethod"),
    // Paid until – Premium is on while this is in the future
    currentPeriodEnd: t.field({
      type: "String",
      resolve: (sub) => sub.currentPeriodEnd.toISOString(),
    }),
    // Stripe: stops at currentPeriodEnd instead of renewing
    cancelAtPeriodEnd: t.field({
      type: "Boolean",
      resolve: (sub) => endsWithPeriod(sub, new Date()),
    }),
    createdAt: t.field({
      type: "String",
      resolve: (sub) => sub.createdAt.toISOString(),
    }),
  }),
});

const PaymentRequestRef = builder.objectRef<PaymentRequest>("PaymentRequest");

PaymentRequestRef.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    kind: t.exposeString("kind"),
    plan: t.exposeString("plan", { nullable: true }),
    status: t.exposeString("status"),
    // Decimal string; null = a donation, the payer chooses
    amount: t.exposeString("amount", { nullable: true }),
    currency: t.exposeString("currency"),
    variableSymbol: t.exposeString("variableSymbol"),
    account: t.exposeString("account"),
    iban: t.exposeString("iban"),
    // Served by this app, see /api/payments/qr/[id]
    qrUrl: t.string({ resolve: (request) => `/api/payments/qr/${request.id}` }),
    cardUrl: t.exposeString("cardUrl", { nullable: true }),
    expiresAt: t.string({
      nullable: true,
      resolve: (request) => request.expiresAt?.toISOString() ?? null,
    }),
  }),
});

const PaymentCheckRef = builder.objectRef<PaymentCheckResult>("PaymentCheck");

PaymentCheckRef.implement({
  fields: (t) => ({
    request: t.field({ type: PaymentRequestRef, resolve: (check) => check.request }),
    retryAfterSeconds: t.exposeInt("retryAfterSeconds"),
  }),
});

const PremiumOfferRef = builder.objectRef<{ available: boolean }>("PremiumOffer");

PremiumOfferRef.implement({
  fields: (t) => ({
    // false = payments aren't configured on this server
    available: t.exposeBoolean("available"),
    monthlyPrice: t.int({ resolve: () => PRICES_CZK.monthly }),
    yearlyPrice: t.int({ resolve: () => PRICES_CZK.yearly }),
    currency: t.string({ resolve: () => "CZK" }),
  }),
});

// Query: the subscription row that says until when Premium is paid
builder.queryField("subscription", (t) =>
  t.field({
    type: SubscriptionRef,
    nullable: true,
    authScopes: { authenticated: true },
    resolve: async (_root, _args, ctx) => {
      return ctx.services.subscription.getSubscription(ctx.userId!);
    },
  }),
);

// Query: the subscription Stripe still bills (sold before prepaid periods), if any
builder.queryField("stripeSubscription", (t) =>
  t.field({
    type: SubscriptionRef,
    nullable: true,
    authScopes: { authenticated: true },
    resolve: async (_root, _args, ctx) => {
      return ctx.services.subscription.getStripeSubscription(ctx.userId!);
    },
  }),
);

// Query: whether Premium can be bought here, and for how much
builder.queryField("premiumOffer", (t) =>
  t.field({
    type: PremiumOfferRef,
    authScopes: { authenticated: true },
    resolve: (_root, _args, ctx) => ({ available: ctx.services.payment.isPurchaseAvailable() }),
  }),
);

// Query: the Premium payment the user has started and not paid yet
builder.queryField("pendingPremiumPayment", (t) =>
  t.field({
    type: PaymentRequestRef,
    nullable: true,
    authScopes: { authenticated: true },
    resolve: async (_root, _args, ctx) => {
      return ctx.services.payment.getPendingPremiumRequest(ctx.userId!);
    },
  }),
);

// Query: payment details for a voluntary donation (null when payments aren't configured)
builder.queryField("donationInfo", (t) =>
  t.field({
    type: PaymentRequestRef,
    nullable: true,
    authScopes: { authenticated: true },
    resolve: async (_root, _args, ctx) => {
      return ctx.services.payment.getDonationRequest(ctx.userId!);
    },
  }),
);

// Mutation: start paying for one period of Premium
builder.mutationField("startPremiumPayment", (t) =>
  t.field({
    type: PaymentRequestRef,
    authScopes: { authenticated: true },
    args: {
      plan: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) => {
      return ctx.services.payment.startPremiumPurchase(ctx.userId!, toPlan(args.plan), baseUrl());
    },
  }),
);

// Mutation: "verify payment" – look at the bank now
builder.mutationField("checkPayment", (t) =>
  t.field({
    type: PaymentCheckRef,
    authScopes: { authenticated: true },
    args: {
      id: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) => {
      return ctx.services.payment.checkRequest(ctx.userId!, args.id);
    },
  }),
);

// Mutation: give up a payment that hasn't been paid
builder.mutationField("cancelPayment", (t) =>
  t.field({
    type: "Boolean",
    authScopes: { authenticated: true },
    args: {
      id: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) => {
      await ctx.services.payment.cancelRequest(ctx.userId!, args.id);
      return true;
    },
  }),
);

// Mutation: create Stripe customer portal session (subscriptions sold before prepaid periods)
builder.mutationField("createCustomerPortalSession", (t) =>
  t.field({
    type: "String",
    authScopes: { authenticated: true },
    resolve: async (_root, _args, ctx) => {
      return ctx.services.payment.createCustomerPortalSession(ctx.userId!, baseUrl());
    },
  }),
);
