import { IDEMPOTENCY_KEY_HEADER } from "@/domain/entities/idempotency";

/**
 * Apollo context that makes HttpLink send the mutation's idempotency key. The server
 * executes a mutation once per key and answers repeats with the stored result, so a
 * mutation whose response got lost can be sent again safely.
 */
export function idempotencyContext(
  key: string,
  headers?: Record<string, string>,
): { headers: Record<string, string> } {
  return { headers: { ...headers, [IDEMPOTENCY_KEY_HEADER]: key } };
}
