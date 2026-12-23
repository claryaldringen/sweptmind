import type { PremiumPlan } from "./subscription";

export type PaymentRequestKind = "premium" | "donation";

export type PaymentRequestStatus = "pending" | "paid" | "expired" | "cancelled" | "refunded";

/** A payment request created in Účtárna, as SweptMind remembers it. */
export interface PaymentRequest {
  id: string;
  /** null = the shared donation request of the public landing page. */
  userId: string | null;
  kind: PaymentRequestKind;
  plan: PremiumPlan | null;
  reference: string;
  /** Id of the request in Účtárna. */
  remoteId: string;
  status: PaymentRequestStatus;
  /** CZK as a decimal string ("49.00"); null for a donation, where the payer chooses. */
  amount: string | null;
  currency: string;
  variableSymbol: string;
  /** Domestic account number ("123456789/2010"). */
  account: string;
  iban: string;
  /** Card payment page; null when cards are off. */
  cardUrl: string | null;
  expiresAt: Date | null;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatePaymentRequestInput {
  id: string;
  userId: string | null;
  kind: PaymentRequestKind;
  plan: PremiumPlan | null;
  reference: string;
  remoteId: string;
  amount: string | null;
  currency: string;
  variableSymbol: string;
  account: string;
  iban: string;
  cardUrl: string | null;
  expiresAt: Date | null;
}

/** The Premium time one payment added. */
export interface PaymentCredit {
  id: string;
  userId: string;
  /** Id of the request in Účtárna. */
  paymentRequestId: string;
  plan: PremiumPlan;
  amount: string;
  currency: string;
  transactionId: string | null;
  periodStart: Date;
  periodEnd: Date;
  refundedAt: Date | null;
  createdAt: Date;
}

export interface CreatePaymentCreditInput {
  paymentRequestId: string;
  plan: PremiumPlan;
  amount: string;
  currency: string;
  transactionId: string | null;
  periodStart: Date;
  periodEnd: Date;
}
