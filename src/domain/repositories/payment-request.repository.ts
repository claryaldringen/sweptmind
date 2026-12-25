import type {
  CreatePaymentCreditInput,
  CreatePaymentRequestInput,
  PaymentCredit,
  PaymentRequest,
  PaymentRequestKind,
  PaymentRequestStatus,
} from "../entities/payment-request";
import type { PremiumPlan, Subscription } from "../entities/subscription";

/** What crediting a payment may touch, inside one transaction that holds the user's lock. */
export interface IPremiumLedger {
  findCredit(paymentRequestId: string): Promise<PaymentCredit | undefined>;
  /** false = this payment request already has a credit (unique constraint). */
  insertCredit(input: CreatePaymentCreditInput): Promise<boolean>;
  markCreditRefunded(creditId: string, at: Date): Promise<void>;
  /** Latest paid-until over all of the user's subscription rows. */
  latestPeriodEnd(): Promise<Date | null>;
  findPrepaid(): Promise<Subscription | undefined>;
  /** Creates the user's prepaid row or moves its period. */
  savePrepaid(period: { plan: PremiumPlan; start: Date; end: Date }): Promise<void>;
  setRequestStatus(
    remoteId: string,
    status: PaymentRequestStatus,
    paidAt?: Date | null,
  ): Promise<void>;
}

export interface IPaymentRequestRepository {
  create(input: CreatePaymentRequestInput): Promise<PaymentRequest>;
  findById(id: string): Promise<PaymentRequest | undefined>;
  findByRemoteId(remoteId: string): Promise<PaymentRequest | undefined>;
  /** Pending requests of a user (null = the public ones), oldest first. */
  findPending(userId: string | null, kind?: PaymentRequestKind): Promise<PaymentRequest[]>;
  updateStatus(id: string, status: PaymentRequestStatus, paidAt?: Date | null): Promise<void>;
  /**
   * Runs `work` in one transaction that holds a lock on the user's row, so two payments of
   * one user are never credited at the same time. Returns null without running it when the
   * user no longer exists.
   */
  withUserLock<T>(userId: string, work: (ledger: IPremiumLedger) => Promise<T>): Promise<T | null>;
}
