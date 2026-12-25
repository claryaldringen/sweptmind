import { and, eq, isNull, lt } from "drizzle-orm";
import type { Database } from "@/server/db";
import { idempotencyKeys } from "@/server/db/schema";
import type { IIdempotencyRepository } from "@/domain/repositories/idempotency.repository";
import type {
  IdempotencyClaimInput,
  IdempotencyRecord,
  IdempotentResponse,
} from "@/domain/entities/idempotency";

export class DrizzleIdempotencyRepository implements IIdempotencyRepository {
  constructor(private readonly db: Database) {}

  async insertPending(input: IdempotencyClaimInput): Promise<boolean> {
    const inserted = await this.db
      .insert(idempotencyKeys)
      .values({ ...input, response: null })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    return inserted.length > 0;
  }

  async find(userId: string, key: string): Promise<IdempotencyRecord | undefined> {
    const [record] = await this.db
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)))
      .limit(1);
    return record;
  }

  async takeOverStale(input: IdempotencyClaimInput, startedBefore: Date): Promise<boolean> {
    const taken = await this.db
      .update(idempotencyKeys)
      .set({ claimId: input.claimId, createdAt: input.createdAt })
      .where(
        and(
          eq(idempotencyKeys.userId, input.userId),
          eq(idempotencyKeys.key, input.key),
          isNull(idempotencyKeys.response),
          lt(idempotencyKeys.createdAt, startedBefore),
        ),
      )
      .returning({ key: idempotencyKeys.key });
    return taken.length > 0;
  }

  async complete(
    userId: string,
    key: string,
    claimId: string,
    response: IdempotentResponse,
  ): Promise<void> {
    await this.db
      .update(idempotencyKeys)
      .set({ response })
      .where(
        and(
          eq(idempotencyKeys.userId, userId),
          eq(idempotencyKeys.key, key),
          eq(idempotencyKeys.claimId, claimId),
        ),
      );
  }

  async deletePending(userId: string, key: string, claimId: string): Promise<void> {
    await this.db
      .delete(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.userId, userId),
          eq(idempotencyKeys.key, key),
          eq(idempotencyKeys.claimId, claimId),
          isNull(idempotencyKeys.response),
        ),
      );
  }

  async deleteOlderThan(date: Date): Promise<void> {
    await this.db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, date));
  }
}
