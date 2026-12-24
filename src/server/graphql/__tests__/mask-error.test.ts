import { describe, expect, it } from "vitest";
import type { GraphQLError } from "graphql";
import { createSchema, createYoga } from "graphql-yoga";
import { createGraphQLError } from "../graphql-error";
import { z } from "zod";
import { DomainError, invalid, notFound } from "@/domain/errors";
import { maskError } from "../mask-error";

/** What graphql-js hands to maskError: the thrown error wrapped with its path. */
const located = (original: Error) =>
  createGraphQLError(original.message, { path: ["updateTask"], originalError: original });

describe("maskError", () => {
  it("lets a domain error through with its code and params", () => {
    const masked = maskError(located(notFound("task")), "Unexpected error.") as GraphQLError;

    expect(masked.message).toBe("Task not found");
    expect(masked.path).toEqual(["updateTask"]);
    expect(masked.extensions).toEqual({ code: "NOT_FOUND", params: { entity: "task" } });
  });

  it("passes the reason of a domain error", () => {
    const error = invalid("DUE_DATE_END_BEFORE_START", "Due date end is before its start");
    const masked = maskError(located(error), "Unexpected error.") as GraphQLError;

    expect(masked.extensions).toEqual({
      code: "VALIDATION",
      reason: "DUE_DATE_END_BEFORE_START",
    });
  });

  it("recognises a domain error that was not wrapped", () => {
    const masked = maskError(
      new DomainError("CONFLICT", "Already connected"),
      "Unexpected error.",
    ) as GraphQLError;

    expect(masked.extensions.code).toBe("CONFLICT");
  });

  it("turns a Zod failure into VALIDATION with the failed fields", () => {
    const result = z.object({ title: z.string().min(1) }).safeParse({ title: "" });
    if (result.success) throw new Error("expected a validation failure");

    const masked = maskError(located(result.error), "Unexpected error.") as GraphQLError;

    expect(masked.message).toBe("Invalid input");
    expect(masked.extensions.code).toBe("VALIDATION");
    expect(masked.extensions.issues).toEqual([{ path: "title", message: expect.any(String) }]);
  });

  it("masks a plain error", () => {
    const masked = maskError(
      located(new Error("connect ECONNREFUSED 127.0.0.1:5432")),
      "Unexpected error.",
      false,
    ) as GraphQLError;

    expect(masked.message).toBe("Unexpected error.");
    expect(masked.extensions.code).toBe("INTERNAL_SERVER_ERROR");
    expect(JSON.stringify(masked)).not.toContain("ECONNREFUSED");
  });

  it("keeps a GraphQLError thrown by a resolver as it is", () => {
    const original = createGraphQLError("Too many", { extensions: { code: "API_TOKEN_LIMIT" } });

    expect(maskError(original, "Unexpected error.")).toBe(original);
  });
});

describe("maskError inside Yoga", () => {
  const yoga = createYoga({
    schema: createSchema({
      typeDefs: /* GraphQL */ `
        type Query {
          domain: Boolean
          plain: Boolean
        }
      `,
      resolvers: {
        Query: {
          domain: () => {
            throw notFound("list");
          },
          plain: () => {
            throw new Error("secret database detail");
          },
        },
      },
    }),
    maskedErrors: { maskError, isDev: false },
    logging: false,
  });

  async function run(query: string) {
    const response = await yoga.fetch("http://localhost/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query }),
    });
    return (await response.json()) as {
      errors: { message: string; extensions?: Record<string, unknown> }[];
    };
  }

  it("sends the domain error to the client", async () => {
    const { errors } = await run("{ domain }");

    expect(errors[0].message).toBe("List not found");
    expect(errors[0].extensions).toEqual({ code: "NOT_FOUND", params: { entity: "list" } });
  });

  it("hides everything else", async () => {
    const body = await run("{ plain }");

    expect(body.errors[0].message).toBe("Unexpected error.");
    expect(JSON.stringify(body)).not.toContain("secret");
  });
});
