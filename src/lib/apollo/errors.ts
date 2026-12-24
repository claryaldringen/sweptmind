import type { ApolloLink } from "@apollo/client";
import { IDEMPOTENCY_IN_PROGRESS_CODE } from "@/domain/entities/idempotency";
import {
  CombinedGraphQLErrors,
  LinkError,
  ServerError,
  ServerParseError,
} from "@apollo/client/errors";
import { isDomainErrorCode } from "@/domain/errors";

/**
 * What a failed replay of a queued mutation means for the rest of the queue:
 * - `transient` – the server was not reached (or is temporarily down); keep the mutation, retry later
 * - `auth` – the session is gone; keep the queue, nothing will pass until the user signs in again
 * - `application` – the server answered and refused this mutation; retrying cannot help
 */
export type SyncErrorKind = "transient" | "auth" | "application";

function httpStatus(error: unknown): number | null {
  if (ServerError.is(error) || ServerParseError.is(error)) return error.statusCode;
  return null;
}

function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export function classifySyncError(error: unknown): SyncErrorKind {
  if (CombinedGraphQLErrors.is(error)) {
    // The first attempt with the same idempotency key is still running on the server
    if (error.errors.some((e) => e.extensions?.code === IDEMPOTENCY_IN_PROGRESS_CODE)) {
      return "transient";
    }
    // Pothos scope-auth: "Not authorized to resolve Mutation.x". A domain rejection
    // (NOT_FOUND, VALIDATION, CONFLICT) is never a lost session, whatever its wording.
    const unauthorized = error.errors.some(
      (e) =>
        !isDomainErrorCode(e.extensions?.code) &&
        (e.extensions?.code === "UNAUTHENTICATED" || e.message.startsWith("Not authorized")),
    );
    return unauthorized ? "auth" : "application";
  }

  const status = httpStatus(error);
  if (status !== null) {
    if (status === 401 || status === 403) return "auth";
    return isTransientStatus(status) ? "transient" : "application";
  }

  // A failed fetch surfaces as a plain error that went through the link chain.
  // Anything else (bad stored document, cache write error…) fails the same way every time.
  return LinkError.is(error) ? "transient" : "application";
}

/**
 * Seen from inside the link chain: did the request fail before the server could
 * have processed it? Only then is it safe to queue the mutation for later.
 * (A 500/504 may have been processed – replaying it could apply it twice.)
 */
export function isConnectivityError(error: unknown): boolean {
  if (CombinedGraphQLErrors.is(error)) return false;
  if (error instanceof Error && error.name === "AbortError") return false;
  const status = httpStatus(error);
  if (status !== null) return status === 502 || status === 503;
  return true;
}

function isQuery(operation: Pick<ApolloLink.Operation, "query">): boolean {
  return operation.query.definitions.some(
    (d) => d.kind === "OperationDefinition" && d.operation === "query",
  );
}

/**
 * RetryLink condition: only queries are retried. A mutation whose response got
 * lost may already be applied – sending it again would toggle back, clone twice
 * or hit a primary key.
 */
export function shouldRetry(
  error: unknown,
  operation: Pick<ApolloLink.Operation, "query">,
): boolean {
  if (!error || !isQuery(operation)) return false;
  const statusCode = (error as { statusCode?: unknown }).statusCode;
  if (typeof statusCode === "number" && statusCode < 500) return false;
  return true;
}
