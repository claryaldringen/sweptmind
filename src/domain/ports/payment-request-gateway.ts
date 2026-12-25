/** A payment request as Účtárna reports it. */
export interface RemotePaymentRequest {
  id: string;
  reference: string;
  kind: "payment" | "donation";
  status: "pending" | "paid" | "expired" | "cancelled";
  /** Decimal string in CZK ("49.00"); null for a donation without an amount. */
  amount: string | null;
  currency: string;
  variableSymbol: string;
  expiresAt: Date | null;
  paidAt: Date | null;
  /** What actually arrived; differs from `amount` only after manual matching. */
  paidAmount: string | null;
  paidCurrency: string | null;
  /** Sum of card refunds. */
  refundedAmount: string;
  /** Deliberately without the payer's name and account – SweptMind has no use for them. */
  payer: { method: string; transactionId: string; test: boolean } | null;
  payment: { account: string; iban: string; cardUrl: string | null };
}

export interface CreateRemotePaymentRequestInput {
  /** Unique per request; creating again with the same reference returns the same request. */
  reference: string;
  kind: "payment" | "donation";
  /** Decimal string in CZK; null only for a donation. */
  amount: string | null;
  description: string;
  expiresAt: Date | null;
  /** Where the card payment page sends the payer afterwards. */
  returnUrl: string | null;
  metadata: Record<string, string>;
}

export interface RemotePaymentCheck {
  request: RemotePaymentRequest;
  /** How long to wait before the next check is worth it; 0 = any time. */
  retryAfterSeconds: number;
}

/** Účtárna – the one place that reads the bank account and talks to Stripe for one-off payments. */
export interface IPaymentRequestGateway {
  create(input: CreateRemotePaymentRequestInput): Promise<RemotePaymentRequest>;
  /** null = no such request. */
  get(id: string): Promise<RemotePaymentRequest | null>;
  /** Makes Účtárna look at the bank (and Stripe) right away; null = no such request. */
  check(id: string): Promise<RemotePaymentCheck | null>;
  /**
   * Cancels an unpaid request and returns its state afterwards – a request that was paid in
   * the meantime stays paid. null = no such request.
   */
  cancel(id: string): Promise<RemotePaymentRequest | null>;
  /** PNG of the payment QR code; null = no such request. */
  fetchQrCode(id: string): Promise<Uint8Array | null>;
}
