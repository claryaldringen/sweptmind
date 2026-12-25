import { getOperationAST, type ExecutionResult } from "graphql";
import type { Plugin } from "graphql-yoga";
import { createGraphQLError } from "./graphql-error";
import {
  IDEMPOTENCY_IN_PROGRESS_CODE,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENCY_KEY_REUSED_CODE,
  parseIdempotencyKey,
  type IdempotentResponse,
} from "@/domain/entities/idempotency";
import {
  IdempotencyInProgressError,
  IdempotencyKeyReusedError,
  type IdempotencyService,
} from "@/domain/services/idempotency.service";

type IdempotencyPort = Pick<IdempotencyService, "claim" | "complete" | "release">;

/** What the plugin reads from the GraphQL context (Yoga adds `request` itself). */
interface IdempotencyContext {
  userId?: string | null;
  request?: { headers: Headers };
}

function isSingleResult(result: unknown): result is ExecutionResult {
  return (
    typeof result === "object" &&
    result !== null &&
    !(Symbol.asyncIterator in result) &&
    ("data" in result || "errors" in result)
  );
}

/**
 * The answer to remember, or null when the mutation was refused and may be sent again.
 *
 * An error on a top-level field (or one without a path) means the mutation itself threw –
 * nothing is stored, the key is released and a later request executes again. An error
 * deeper in the response means the mutation went through and only reading the result
 * failed – that must not run twice, so the answer is stored with the error made anonymous.
 */
export function storableResponse(result: ExecutionResult): IdempotentResponse | null {
  const errors = result.errors ?? [];
  if (errors.some((error) => !error.path || error.path.length < 2)) return null;

  const response: IdempotentResponse = { data: result.data ?? null };
  if (errors.length > 0) {
    response.errors = errors.map((error) => ({ message: "Unexpected error.", path: error.path }));
  }
  return JSON.parse(JSON.stringify(response)) as IdempotentResponse;
}

function toExecutionResult(response: IdempotentResponse): ExecutionResult {
  const stored = response as {
    data?: ExecutionResult["data"];
    errors?: Array<{ message: string; path?: Array<string | number> }>;
  };
  const result: ExecutionResult = { data: stored.data ?? null };
  if (stored.errors?.length) {
    result.errors = stored.errors.map((error) =>
      createGraphQLError(error.message, { path: error.path }),
    );
  }
  return result;
}

/**
 * Mutations that arrive with an `X-Idempotency-Key` header are executed once per user and
 * key; a repeat (offline queue replay after a lost response) gets the stored answer.
 *
 * Requests without the header – the CLI, older cached clients – and queries are untouched.
 * If the store itself fails (e.g. the table is not there yet), the mutation executes as if
 * it had no key: losing the protection is better than refusing the user's change.
 */
export function createIdempotencyPlugin(service: IdempotencyPort): Plugin {
  return {
    async onExecute({ args, setResultAndStopExecution }) {
      const context = args.contextValue as IdempotencyContext;
      const userId = context.userId;
      const key = parseIdempotencyKey(context.request?.headers.get(IDEMPOTENCY_KEY_HEADER));
      if (!userId || !key) return;

      const operation = getOperationAST(args.document, args.operationName);
      if (operation?.operation !== "mutation") return;
      const operationName = operation.name?.value ?? "";

      let claimId: string;
      try {
        const claim = await service.claim(userId, key, operationName);
        if (claim.status === "replay") {
          setResultAndStopExecution(toExecutionResult(claim.response));
          return;
        }
        claimId = claim.claimId;
      } catch (err) {
        if (err instanceof IdempotencyInProgressError) {
          setResultAndStopExecution({
            errors: [
              createGraphQLError(err.message, {
                extensions: {
                  code: IDEMPOTENCY_IN_PROGRESS_CODE,
                  http: { status: 503, headers: { "Retry-After": "5" } },
                },
              }),
            ],
          });
          return;
        }
        if (err instanceof IdempotencyKeyReusedError) {
          setResultAndStopExecution({
            errors: [
              createGraphQLError(err.message, {
                extensions: { code: IDEMPOTENCY_KEY_REUSED_CODE },
              }),
            ],
          });
          return;
        }
        console.error("[Idempotency] Store unavailable, executing without it:", err);
        return;
      }

      return {
        async onExecuteDone({ result }) {
          try {
            const response = isSingleResult(result) ? storableResponse(result) : null;
            if (response) await service.complete(userId, key, claimId, response);
            else await service.release(userId, key, claimId);
          } catch (err) {
            // The record stays unfinished; a repeat takes it over once it is stale
            console.error("[Idempotency] Could not store the result:", err);
          }
        },
      };
    },
  };
}
