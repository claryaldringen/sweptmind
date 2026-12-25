import { describe, expect, it } from "vitest";
import { gql } from "@apollo/client";
import { CombinedGraphQLErrors, registerLinkError, ServerError } from "@apollo/client/errors";
import { classifySyncError, isConnectivityError, shouldRetry } from "../errors";

const serverError = (status: number) =>
  new ServerError(`Response not successful: ${status}`, {
    response: new Response("", { status }),
    bodyText: "",
  });

const graphQLError = (message: string) => new CombinedGraphQLErrors({ errors: [{ message }] });

function fetchFailure() {
  const error = new TypeError("Failed to fetch");
  registerLinkError(error);
  return error;
}

describe("classifySyncError", () => {
  it("treats a failed fetch as transient", () => {
    expect(classifySyncError(fetchFailure())).toBe("transient");
  });

  it("treats 5xx, 408 and 429 as transient", () => {
    for (const status of [500, 502, 503, 504, 408, 429]) {
      expect(classifySyncError(serverError(status))).toBe("transient");
    }
  });

  it("treats a GraphQL error as an application error", () => {
    expect(classifySyncError(graphQLError("Task not found"))).toBe("application");
  });

  it("keeps a mutation whose first attempt is still running on the server", () => {
    const busy = new CombinedGraphQLErrors({
      errors: [{ message: "busy", extensions: { code: "IDEMPOTENCY_IN_PROGRESS" } }],
    });
    expect(classifySyncError(busy)).toBe("transient");
  });

  it("treats a rejected request (400) as an application error", () => {
    expect(classifySyncError(serverError(400))).toBe("application");
  });

  it("recognises a lost session", () => {
    expect(classifySyncError(graphQLError("Not authorized to resolve Mutation.updateTask"))).toBe(
      "auth",
    );
    expect(classifySyncError(serverError(401))).toBe("auth");
  });

  it("recognises a lost session by its code", () => {
    const error = new CombinedGraphQLErrors({
      errors: [{ message: "Sign in first", extensions: { code: "UNAUTHENTICATED" } }],
    });

    expect(classifySyncError(error)).toBe("auth");
  });

  it("treats a domain rejection as refused for good, whatever its wording", () => {
    for (const code of ["NOT_FOUND", "VALIDATION", "CONFLICT"]) {
      const error = new CombinedGraphQLErrors({
        errors: [{ message: "Not authorized to touch this", extensions: { code } }],
      });
      expect(classifySyncError(error)).toBe("application");
      expect(isConnectivityError(error)).toBe(false);
    }
  });

  it("does not let an error from outside the link chain block the queue", () => {
    expect(classifySyncError(new Error("Stored mutation cannot be parsed"))).toBe("application");
  });
});

describe("isConnectivityError", () => {
  it("is true when the request never reached the server", () => {
    expect(isConnectivityError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isConnectivityError(serverError(502))).toBe(true);
    expect(isConnectivityError(serverError(503))).toBe(true);
  });

  it("is false when the server may have processed the mutation", () => {
    expect(isConnectivityError(serverError(500))).toBe(false);
    expect(isConnectivityError(serverError(504))).toBe(false);
    expect(isConnectivityError(serverError(400))).toBe(false);
    expect(isConnectivityError(graphQLError("Task not found"))).toBe(false);
  });

  it("is false for an aborted request", () => {
    expect(isConnectivityError(new DOMException("Aborted", "AbortError"))).toBe(false);
  });
});

describe("shouldRetry", () => {
  const query = {
    query: gql`
      query Q {
        lists {
          id
        }
      }
    `,
  };
  const mutation = {
    query: gql`
      mutation M {
        toggleTaskCompleted(id: "1") {
          id
        }
      }
    `,
  };

  it("retries queries on network errors and 5xx", () => {
    expect(shouldRetry(new TypeError("Failed to fetch"), query)).toBe(true);
    expect(shouldRetry(serverError(503), query)).toBe(true);
  });

  it("does not retry queries on 4xx", () => {
    expect(shouldRetry(serverError(400), query)).toBe(false);
  });

  it("never retries mutations", () => {
    expect(shouldRetry(new TypeError("Failed to fetch"), mutation)).toBe(false);
    expect(shouldRetry(serverError(503), mutation)).toBe(false);
  });
});
