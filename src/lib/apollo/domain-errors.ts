import type { ApolloLink } from "@apollo/client";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import {
  isDomainErrorCode,
  isDomainErrorReason,
  type DomainErrorCode,
  type DomainErrorParams,
  type DomainErrorReason,
} from "@/domain/errors";
import { REPLAY_CONTEXT_KEY } from "./sync-manager";

/** A rejection the server explained (see src/server/graphql/mask-error.ts). */
export interface ClientDomainError {
  code: DomainErrorCode;
  reason?: DomainErrorReason;
  params?: DomainErrorParams;
}

/**
 * Mutation context flag: the caller shows the rejection itself (inline message),
 * so the global toast must stay quiet.
 */
export const HANDLES_DOMAIN_ERRORS_KEY = "handlesDomainErrors";

function toParams(value: unknown): DomainErrorParams | undefined {
  if (value == null || typeof value !== "object") return undefined;
  const params: DomainErrorParams = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string" || typeof item === "number") params[key] = item;
  }
  return params;
}

/** The first coded rejection in an Apollo error, or null (network error, masked error…). */
export function getDomainError(error: unknown): ClientDomainError | null {
  if (!CombinedGraphQLErrors.is(error)) return null;
  for (const { extensions } of error.errors) {
    const code = extensions?.code;
    if (!isDomainErrorCode(code)) continue;
    const reason = extensions?.reason;
    return {
      code,
      reason: isDomainErrorReason(reason) ? reason : undefined,
      params: toParams(extensions?.params),
    };
  }
  return null;
}

const REASON_KEYS: Record<DomainErrorReason, string> = {
  DUE_DATE_END_BEFORE_START: "errors.dueDateEndBeforeStart",
  CIRCULAR_DEPENDENCY: "errors.circularDependency",
  INVITE_USED: "errors.inviteUsed",
  INVITE_EXPIRED: "errors.inviteExpired",
  SELF_CONNECTION: "errors.selfConnection",
  ALREADY_CONNECTED: "errors.alreadyConnected",
  NOT_CONNECTED: "errors.notConnected",
};

const CODE_KEYS: Record<DomainErrorCode, string> = {
  NOT_FOUND: "errors.notFound",
  VALIDATION: "errors.validation",
  CONFLICT: "errors.conflict",
};

/** Dictionary key of the message for the user – the reason if there is one, else the code. */
export function domainErrorKey(error: ClientDomainError): string {
  return error.reason ? REASON_KEYS[error.reason] : CODE_KEYS[error.code];
}

type Listener = (error: ClientDomainError) => void;

const listeners = new Set<Listener>();

/** The link chain lives outside React; `DomainErrorToaster` listens here and shows the toast. */
export function subscribeDomainErrors(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function isMutation(operation: Pick<ApolloLink.Operation, "query">): boolean {
  return operation.query.definitions.some(
    (d) => d.kind === "OperationDefinition" && d.operation === "mutation",
  );
}

/**
 * Called by the error link. Announces a rejected mutation unless someone else tells
 * the user: a replayed offline mutation is counted by the sync notice, a caller with
 * `handlesDomainErrors` shows its own message. Failed queries are left to their views.
 */
export function reportDomainError(
  error: unknown,
  operation: Pick<ApolloLink.Operation, "query" | "getContext">,
): void {
  if (!isMutation(operation)) return;
  const context = operation.getContext();
  if (context[REPLAY_CONTEXT_KEY] || context[HANDLES_DOMAIN_ERRORS_KEY]) return;
  const domainError = getDomainError(error);
  if (!domainError) return;
  listeners.forEach((listener) => listener(domainError));
}
