import { afterEach, describe, expect, it, vi } from "vitest";
import { gql } from "@apollo/client";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import {
  domainErrorKey,
  getDomainError,
  HANDLES_DOMAIN_ERRORS_KEY,
  reportDomainError,
  subscribeDomainErrors,
} from "../domain-errors";
import { REPLAY_CONTEXT_KEY } from "../sync-manager";
import { DOMAIN_ERROR_CODES, DOMAIN_ERROR_REASONS } from "@/domain/errors";
import { en } from "@/lib/i18n/dictionaries/en";

const graphQLError = (message: string, extensions?: Record<string, unknown>) =>
  new CombinedGraphQLErrors({ errors: [{ message, extensions }] });

const MUTATION = gql`
  mutation UpdateTask($id: String!) {
    updateTask(id: $id) {
      id
    }
  }
`;

const QUERY = gql`
  query Task($id: String!) {
    task(id: $id) {
      id
    }
  }
`;

const operation = (query = MUTATION, context: Record<string, unknown> = {}) => ({
  query,
  getContext: () => context,
});

describe("getDomainError", () => {
  it("reads code, reason and params", () => {
    const error = graphQLError("Task not found", {
      code: "NOT_FOUND",
      params: { entity: "task" },
    });

    expect(getDomainError(error)).toEqual({
      code: "NOT_FOUND",
      reason: undefined,
      params: { entity: "task" },
    });
    expect(
      getDomainError(graphQLError("x", { code: "VALIDATION", reason: "CIRCULAR_DEPENDENCY" }))
        ?.reason,
    ).toBe("CIRCULAR_DEPENDENCY");
  });

  it("ignores masked errors, other codes and network errors", () => {
    expect(getDomainError(graphQLError("Unexpected error."))).toBeNull();
    expect(
      getDomainError(graphQLError("Unexpected error.", { code: "INTERNAL_SERVER_ERROR" })),
    ).toBeNull();
    expect(getDomainError(graphQLError("x", { code: "API_TOKEN_LIMIT" }))).toBeNull();
    expect(getDomainError(new TypeError("Failed to fetch"))).toBeNull();
  });

  it("drops a reason it does not know (newer server)", () => {
    const error = graphQLError("x", { code: "CONFLICT", reason: "SOMETHING_NEW" });

    expect(getDomainError(error)).toEqual({ code: "CONFLICT", reason: undefined });
  });
});

describe("domainErrorKey", () => {
  const text = (key: string) =>
    key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], en);

  it("has a message for every code and every reason", () => {
    for (const code of DOMAIN_ERROR_CODES) {
      expect(typeof text(domainErrorKey({ code }))).toBe("string");
    }
    for (const reason of DOMAIN_ERROR_REASONS) {
      const key = domainErrorKey({ code: "VALIDATION", reason });
      expect(typeof text(key)).toBe("string");
      expect(key).not.toBe("errors.validation");
    }
  });
});

describe("reportDomainError", () => {
  const listener = vi.fn();
  const unsubscribe = subscribeDomainErrors(listener);
  const rejection = graphQLError("Task not found", { code: "NOT_FOUND" });

  afterEach(() => listener.mockClear());

  it("announces a rejected mutation", () => {
    reportDomainError(rejection, operation());

    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ code: "NOT_FOUND" }));
  });

  it("stays quiet for queries, replays and callers that show the error themselves", () => {
    reportDomainError(rejection, operation(QUERY));
    reportDomainError(rejection, operation(MUTATION, { [REPLAY_CONTEXT_KEY]: true }));
    reportDomainError(rejection, operation(MUTATION, { [HANDLES_DOMAIN_ERRORS_KEY]: true }));

    expect(listener).not.toHaveBeenCalled();
  });

  it("stays quiet for errors without a domain code", () => {
    reportDomainError(graphQLError("Unexpected error."), operation());
    reportDomainError(graphQLError("x", { code: "API_TOKEN_LIMIT" }), operation());

    expect(listener).not.toHaveBeenCalled();
  });

  it("stops after unsubscribing", () => {
    unsubscribe();
    reportDomainError(rejection, operation());

    expect(listener).not.toHaveBeenCalled();
  });
});
