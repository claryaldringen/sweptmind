import type {
  IdempotencyClaimInput,
  IdempotencyRecord,
  IdempotentResponse,
} from "../entities/idempotency";

export interface IIdempotencyRepository {
  /**
   * Records that the mutation is being executed. Returns false when the user already
   * has a record with this key (the unique constraint decides between concurrent requests).
   */
  insertPending(input: IdempotencyClaimInput): Promise<boolean>;
  find(userId: string, key: string): Promise<IdempotencyRecord | undefined>;
  /**
   * Hands an unfinished record that started before `startedBefore` over to a new claim.
   * Returns true only for the one caller that got it.
   */
  takeOverStale(input: IdempotencyClaimInput, startedBefore: Date): Promise<boolean>;
  /** Stores the answer – only for the claim that still owns the record. */
  complete(
    userId: string,
    key: string,
    claimId: string,
    response: IdempotentResponse,
  ): Promise<void>;
  /** Removes the unfinished record of this claim so that the key can be used again. */
  deletePending(userId: string, key: string, claimId: string): Promise<void>;
  deleteOlderThan(date: Date): Promise<void>;
}
