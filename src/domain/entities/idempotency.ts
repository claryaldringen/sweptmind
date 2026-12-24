/** HTTP header in which a client names a mutation it may send more than once */
export const IDEMPOTENCY_KEY_HEADER = "x-idempotency-key";

/** GraphQL `extensions.code`: the same mutation is still running – the client should ask again later */
export const IDEMPOTENCY_IN_PROGRESS_CODE = "IDEMPOTENCY_IN_PROGRESS";

/** GraphQL `extensions.code`: the key was already used for a different operation */
export const IDEMPOTENCY_KEY_REUSED_CODE = "IDEMPOTENCY_KEY_REUSED";

const KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

/** The key as sent by the client, or null when missing or not in the expected shape (a UUID fits). */
export function parseIdempotencyKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const key = raw.trim();
  return KEY_PATTERN.test(key) ? key : null;
}

/** The stored answer to a mutation – a JSON-serialisable GraphQL execution result */
export type IdempotentResponse = Record<string, unknown>;

export interface IdempotencyRecord {
  userId: string;
  key: string;
  operationName: string;
  /** Identifies the request that is (or was) executing the mutation */
  claimId: string;
  /** null while the mutation is still running */
  response: IdempotentResponse | null;
  /** When the current execution started */
  createdAt: Date;
}

export interface IdempotencyClaimInput {
  userId: string;
  key: string;
  operationName: string;
  claimId: string;
  createdAt: Date;
}
