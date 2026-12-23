import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

// Pothos (loaded by Node, not Vite) builds the schema with the CommonJS build of graphql —
// executing it needs the same instance, which a Vite-resolved import would not be
const { graphql } = createRequire(import.meta.url)("graphql") as typeof import("graphql");

// The schema pulls in the composition root — nothing here may touch a real database
vi.mock("@/infrastructure/container", () => ({ services: {}, repos: {} }));
vi.mock("@/server/db", () => ({ db: {} }));

const { schema } = await import("../schema");

type Ctx = Record<string, unknown>;

function context(overrides: Ctx, services: Ctx = {}): Ctx {
  return {
    services,
    loaders: {},
    userId: null,
    viaApiToken: false,
    apiTokenId: null,
    clientIp: "203.0.113.1",
    ...overrides,
  };
}

const sessionUser = { userId: "user-1" };
const tokenUser = { userId: "user-1", viaApiToken: true, apiTokenId: "tok-1" };

async function run(source: string, contextValue: Ctx) {
  return graphql({ schema, source, contextValue });
}

/** Mutations that manage credentials or money — a session is required, a token is not enough */
const SESSION_ONLY: Array<[string, string]> = [
  ["createApiToken", `mutation { createApiToken(name: "x") { id } }`],
  ["revokeApiToken", `mutation { revokeApiToken(id: "tok-2") }`],
  ["getCalendarToken", `mutation { getCalendarToken }`],
  ["regenerateCalendarToken", `mutation { regenerateCalendarToken }`],
  ["disconnectGoogleCalendar", `mutation { disconnectGoogleCalendar }`],
  ["createCheckoutSession", `mutation { createCheckoutSession(plan: "monthly") }`],
  ["createCustomerPortalSession", `mutation { createCustomerPortalSession }`],
  ["generateBankTransferQR", `mutation { generateBankTransferQR(plan: "monthly") }`],
  ["verifyBankPayment", `mutation { verifyBankPayment { found } }`],
  ["deleteAccount", `mutation { deleteAccount(email: "a@b.cz") }`],
];

describe("session auth scope", () => {
  it.each(SESSION_ONLY)("%s is refused for an API token", async (name, source) => {
    // No services at all — reaching a resolver would crash with a different error
    const result = await run(source, context(tokenUser));

    expect(result.errors).toHaveLength(1);
    expect(result.errors![0].message).toBe(`Not authorized to resolve Mutation.${name}`);
    expect(result.errors![0].extensions.code).toBe("FORBIDDEN");
  });

  it.each(SESSION_ONLY)("%s is refused when not signed in", async (_name, source) => {
    const result = await run(source, context({}));

    expect(result.errors).toHaveLength(1);
    expect(result.errors![0].extensions.code).toBe("UNAUTHENTICATED");
  });

  it("lets the browser session create a token", async () => {
    const createToken = vi.fn().mockResolvedValue({
      rawToken: "sm_raw",
      token: { id: "tok-1", name: "x" },
    });
    const result = await run(
      `mutation { createApiToken(name: "x") { rawToken id name } }`,
      context(sessionUser, { apiToken: { createToken } }),
    );

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ createApiToken: { rawToken: "sm_raw", id: "tok-1", name: "x" } });
    expect(createToken).toHaveBeenCalledWith("user-1", "x");
  });

  it("still lets an API token read the token list", async () => {
    const listTokens = vi.fn().mockResolvedValue([]);
    const result = await run(
      `query { apiTokens { id } }`,
      context(tokenUser, { apiToken: { listTokens } }),
    );

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ apiTokens: [] });
  });
});

describe("revokeCurrentApiToken", () => {
  it("revokes exactly the token the request came with", async () => {
    const revokeToken = vi.fn();
    const result = await run(
      `mutation { revokeCurrentApiToken }`,
      context(tokenUser, { apiToken: { revokeToken } }),
    );

    expect(result.data).toEqual({ revokeCurrentApiToken: true });
    expect(revokeToken).toHaveBeenCalledWith("tok-1", "user-1");
  });

  it("does nothing for a browser session", async () => {
    const revokeToken = vi.fn();
    const result = await run(
      `mutation { revokeCurrentApiToken }`,
      context(sessionUser, { apiToken: { revokeToken } }),
    );

    expect(result.data).toEqual({ revokeCurrentApiToken: false });
    expect(revokeToken).not.toHaveBeenCalled();
  });
});

describe("register rate limit", () => {
  it("stops registrations from one address after the limit, other addresses go on", async () => {
    const register = vi.fn().mockResolvedValue({ id: "new-user" });
    const services = {
      auth: { register },
      list: { createDefaultList: vi.fn() },
      user: { updateOnboardingCompleted: vi.fn() },
    };
    const source = `mutation {
      register(input: { name: "Jan", email: "jan@example.com", password: "password123" }) { id }
    }`;

    for (let i = 0; i < 5; i++) {
      const ok = await run(source, context({ clientIp: "198.51.100.7" }, services));
      expect(ok.errors).toBeUndefined();
    }

    const blocked = await run(source, context({ clientIp: "198.51.100.7" }, services));
    expect(blocked.errors![0].extensions.code).toBe("RATE_LIMITED");
    expect(register).toHaveBeenCalledTimes(5);

    const other = await run(source, context({ clientIp: "198.51.100.8" }, services));
    expect(other.errors).toBeUndefined();
  });
});
