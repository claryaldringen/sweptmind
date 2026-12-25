import { ApolloLink, Observable } from "@apollo/client";
import { print } from "graphql";
import { isConnectivityError } from "./errors";
import { idempotencyContext } from "./idempotency";
import { REPLAY_CONTEXT_KEY } from "./sync-manager";

interface QueueTarget {
  shouldQueue(): boolean;
  enqueue(
    operationName: string,
    documentStr: string,
    variables: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<void>;
}

/**
 * Mutations that must not be replayed later: the caller needs the real answer
 * right away (payment, tokens, invitations, AI, import) or they are irreversible.
 * Offline they fail with a network error like any other request.
 */
export const NEVER_QUEUED_MUTATIONS: ReadonlySet<string> = new Set([
  "Register",
  "DeleteAccount",
  "StartPremiumPayment",
  "CheckPayment",
  "CancelPayment",
  "CreateCustomerPortalSession",
  "CreateApiToken",
  "RevokeApiToken",
  "GetCalendarToken",
  "RegenerateCalendarToken",
  "DisconnectGoogleCalendar",
  "CreateConnectionInvite",
  "CreateConnectionInviteFromTask",
  "AcceptConnectionInvite",
  "CancelConnectionInvite",
  "Disconnect",
  "AnalyzeTask",
  "ImportTasks",
  "DeleteAttachment",
]);

function isMutation(operation: ApolloLink.Operation): boolean {
  return operation.query.definitions.some(
    (d) => d.kind === "OperationDefinition" && d.operation === "mutation",
  );
}

const IGNORE = {};

/** The mutation's optimisticResponse, as Apollo passes it down in the context. */
function optimisticData(operation: ApolloLink.Operation): Record<string, unknown> | null {
  const optimistic: unknown = operation.getContext().optimisticResponse;
  if (!optimistic) return null;
  if (typeof optimistic !== "function") return optimistic as Record<string, unknown>;
  try {
    const value = optimistic(operation.variables, { IGNORE });
    return value && value !== IGNORE ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Answer for a queued mutation that has no optimisticResponse: every field the mutation
 * asks for is null ("no result yet"). With `data: null` Apollo would still write the
 * result into the cache and report each of those fields as missing (dev console noise
 * that looks like a bug in the mutation).
 */
function emptyData(operation: ApolloLink.Operation): Record<string, null> {
  const data: Record<string, null> = {};
  for (const definition of operation.query.definitions) {
    if (definition.kind !== "OperationDefinition") continue;
    for (const selection of definition.selectionSet.selections) {
      if (selection.kind === "Field") data[(selection.alias ?? selection.name).value] = null;
    }
  }
  return data;
}

/**
 * Queues mutations that cannot reach the server – offline, behind older queued
 * mutations, or when the request fails on the way – and answers them with their
 * optimistic response (without one, with null for every field – callers must not expect
 * the created object back). Apollo then writes that response into the cache as the
 * mutation result (and runs `update`), so the change stays visible and persisted
 * until the replay brings the real server state.
 */
export function createOfflineLink(sync: QueueTarget): ApolloLink {
  return new ApolloLink((operation, forward) => {
    if (
      !isMutation(operation) ||
      operation.getContext()[REPLAY_CONTEXT_KEY] ||
      NEVER_QUEUED_MUTATIONS.has(operation.operationName ?? "")
    ) {
      return forward(operation);
    }

    // One key for the direct attempt and every replay: if the response gets lost after the
    // server has applied the mutation, the replay gets the stored answer instead of a second run
    const idempotencyKey = crypto.randomUUID();
    operation.setContext((previous) => idempotencyContext(idempotencyKey, previous.headers));

    const queue = (): ApolloLink.Result => {
      void sync.enqueue(
        operation.operationName || "UnknownMutation",
        print(operation.query),
        operation.variables,
        idempotencyKey,
      );
      return { data: optimisticData(operation) ?? emptyData(operation) };
    };

    if (sync.shouldQueue()) {
      return new Observable((observer) => {
        observer.next(queue());
        observer.complete();
      });
    }

    return new Observable((observer) => {
      const subscription = forward(operation).subscribe({
        next: (value) => observer.next(value),
        error: (error) => {
          // navigator.onLine said yes, the network said no
          if (isConnectivityError(error)) {
            observer.next(queue());
            observer.complete();
          } else {
            observer.error(error);
          }
        },
        complete: () => observer.complete(),
      });
      return () => subscription.unsubscribe();
    });
  });
}
