import { and, asc, eq, isNull, max } from "drizzle-orm";
import type { Database } from "@/server/db";
import * as schema from "@/server/db/schema";
import type {
  IPaymentRequestRepository,
  IPremiumLedger,
} from "@/domain/repositories/payment-request.repository";
import type {
  CreatePaymentCreditInput,
  CreatePaymentRequestInput,
  PaymentCredit,
  PaymentRequest,
  PaymentRequestKind,
  PaymentRequestStatus,
} from "@/domain/entities/payment-request";
import type { PremiumPlan, Subscription } from "@/domain/entities/subscription";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export class DrizzlePaymentRequestRepository implements IPaymentRequestRepository {
  constructor(private readonly db: Database) {}

  async create(input: CreatePaymentRequestInput): Promise<PaymentRequest> {
    const [request] = await this.db.insert(schema.paymentRequests).values(input).returning();
    return request;
  }

  async findById(id: string): Promise<PaymentRequest | undefined> {
    return this.db.query.paymentRequests.findFirst({
      where: eq(schema.paymentRequests.id, id),
    });
  }

  async findByRemoteId(remoteId: string): Promise<PaymentRequest | undefined> {
    return this.db.query.paymentRequests.findFirst({
      where: eq(schema.paymentRequests.remoteId, remoteId),
    });
  }

  async findPending(userId: string | null, kind?: PaymentRequestKind): Promise<PaymentRequest[]> {
    return this.db.query.paymentRequests.findMany({
      where: and(
        userId === null
          ? isNull(schema.paymentRequests.userId)
          : eq(schema.paymentRequests.userId, userId),
        eq(schema.paymentRequests.status, "pending"),
        kind ? eq(schema.paymentRequests.kind, kind) : undefined,
      ),
      orderBy: [asc(schema.paymentRequests.createdAt), asc(schema.paymentRequests.id)],
    });
  }

  async updateStatus(
    id: string,
    status: PaymentRequestStatus,
    paidAt?: Date | null,
  ): Promise<void> {
    await this.db
      .update(schema.paymentRequests)
      .set({ status, ...(paidAt && { paidAt }) })
      .where(eq(schema.paymentRequests.id, id));
  }

  async withUserLock<T>(
    userId: string,
    work: (ledger: IPremiumLedger) => Promise<T>,
  ): Promise<T | null> {
    return this.db.transaction(async (tx) => {
      // Serializes crediting per user. NO KEY UPDATE leaves inserts that reference the
      // user (new tasks, …) unblocked.
      const [user] = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, userId))
        .for("no key update");
      if (!user) return null;
      return work(new DrizzlePremiumLedger(tx, userId));
    });
  }
}

class DrizzlePremiumLedger implements IPremiumLedger {
  constructor(
    private readonly tx: Transaction,
    private readonly userId: string,
  ) {}

  async findCredit(paymentRequestId: string): Promise<PaymentCredit | undefined> {
    return this.tx.query.paymentCredits.findFirst({
      where: eq(schema.paymentCredits.paymentRequestId, paymentRequestId),
    });
  }

  async insertCredit(input: CreatePaymentCreditInput): Promise<boolean> {
    const inserted = await this.tx
      .insert(schema.paymentCredits)
      .values({ ...input, userId: this.userId })
      .onConflictDoNothing({ target: schema.paymentCredits.paymentRequestId })
      .returning({ id: schema.paymentCredits.id });
    return inserted.length > 0;
  }

  async markCreditRefunded(creditId: string, at: Date): Promise<void> {
    await this.tx
      .update(schema.paymentCredits)
      .set({ refundedAt: at })
      .where(eq(schema.paymentCredits.id, creditId));
  }

  async latestPeriodEnd(): Promise<Date | null> {
    const [row] = await this.tx
      .select({ end: max(schema.subscriptions.currentPeriodEnd) })
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.userId, this.userId));
    return row?.end ?? null;
  }

  async findPrepaid(): Promise<Subscription | undefined> {
    return this.tx.query.subscriptions.findFirst({
      where: and(
        eq(schema.subscriptions.userId, this.userId),
        eq(schema.subscriptions.paymentMethod, "prepaid"),
      ),
      orderBy: [asc(schema.subscriptions.createdAt), asc(schema.subscriptions.id)],
    });
  }

  async savePrepaid(period: { plan: PremiumPlan; start: Date; end: Date }): Promise<void> {
    const values = {
      plan: period.plan,
      status: "active" as const,
      currentPeriodStart: period.start,
      currentPeriodEnd: period.end,
    };
    const prepaid = await this.findPrepaid();
    if (prepaid) {
      await this.tx
        .update(schema.subscriptions)
        .set(values)
        .where(eq(schema.subscriptions.id, prepaid.id));
    } else {
      await this.tx
        .insert(schema.subscriptions)
        .values({ ...values, userId: this.userId, paymentMethod: "prepaid" });
    }
  }

  async setRequestStatus(
    remoteId: string,
    status: PaymentRequestStatus,
    paidAt?: Date | null,
  ): Promise<void> {
    await this.tx
      .update(schema.paymentRequests)
      .set({ status, ...(paidAt && { paidAt }) })
      .where(eq(schema.paymentRequests.remoteId, remoteId));
  }
}
