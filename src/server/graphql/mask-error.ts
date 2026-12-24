import type { GraphQLErrorOptions } from "graphql";
import { createGraphQLError, maskError as maskUnexpectedError } from "graphql-yoga";
import { ZodError } from "zod";
import { DomainError } from "@/domain/errors";

/**
 * graphql-js wraps whatever a resolver throws in a GraphQLError that carries the
 * original. Read by shape, not `instanceof`: Yoga may load its own copy of `graphql`
 * (ESM next to CJS), and an error from the other copy would fail the class check.
 */
function unwrap(error: unknown): { original: unknown; location: Partial<GraphQLErrorOptions> } {
  if (error instanceof Error && "originalError" in error && error.originalError != null) {
    const wrapper = error as Error & GraphQLErrorOptions;
    return {
      original: wrapper.originalError,
      // Where it happened in the query — kept so the client can tell the field
      location: {
        nodes: wrapper.nodes,
        source: wrapper.source,
        positions: wrapper.positions,
        path: wrapper.path,
      },
    };
  }
  return { original: error, location: {} };
}

/**
 * Decides what the client learns about an error thrown by a resolver (Yoga's
 * `maskedErrors.maskError`):
 * - `DomainError` – the user's own doing; passes with its code, reason and params
 * - `ZodError` from the input validators – passes as `VALIDATION` with the failed fields
 * - anything else – masked by Yoga ("Unexpected error."), details only in development
 */
export function maskError(error: unknown, message: string, isDev?: boolean): Error {
  const { original, location } = unwrap(error);

  if (original instanceof DomainError) {
    return createGraphQLError(original.message, {
      ...location,
      extensions: {
        code: original.code,
        ...(original.reason ? { reason: original.reason } : {}),
        ...(original.params ? { params: original.params } : {}),
      },
    });
  }

  if (original instanceof ZodError) {
    return createGraphQLError("Invalid input", {
      ...location,
      extensions: {
        code: "VALIDATION",
        issues: original.issues.map((issue) => ({
          path: issue.path.map(String).join("."),
          message: issue.message,
        })),
      },
    });
  }

  return maskUnexpectedError(error, message, isDev);
}
