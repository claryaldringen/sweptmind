import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const resolveToken = vi.fn();
const getById = vi.fn();
const sessionAuth = vi.fn();

vi.mock("@/infrastructure/container", () => ({
  services: { apiToken: { resolveToken }, user: { getById } },
  repos: {},
}));
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/lib/auth", () => ({ auth: sessionAuth }));
vi.mock("@/server/graphql/dataloaders", () => ({ createDataLoaders: () => ({}) }));

process.env.AUTH_URL = "https://app.example";
const { GET, POST, OPTIONS } = await import("../route");

const ENDPOINT = "https://0.0.0.0:3005/api/graphql";
let ipCounter = 0;

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new NextRequest(ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        // A fresh address per request keeps the per-IP rate limit out of the way
        "x-forwarded-for": `203.0.113.${++ipCounter}`,
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionAuth.mockResolvedValue(null);
  resolveToken.mockResolvedValue(null);
});

describe("GraphQL endpoint", () => {
  it("resolves an API token once per request and writes nothing twice", async () => {
    resolveToken.mockResolvedValue({ userId: "user-1", tokenId: "tok-1" });
    getById.mockResolvedValue({ id: "user-1", name: "Jan", email: "jan@example.com" });

    const res = await post({ query: "{ me { id } }" }, { authorization: "Bearer sm_abc" });
    const json = await res.json();

    expect(json).toEqual({ data: { me: { id: "user-1" } } });
    expect(resolveToken).toHaveBeenCalledTimes(1);
    expect(sessionAuth).not.toHaveBeenCalled();
  });

  it("resolves the session once per request", async () => {
    sessionAuth.mockResolvedValue({ user: { id: "user-1" } });
    getById.mockResolvedValue({ id: "user-1", name: "Jan", email: "jan@example.com" });

    const res = await post({ query: "{ me { id } }" });

    expect((await res.json()).data).toEqual({ me: { id: "user-1" } });
    expect(sessionAuth).toHaveBeenCalledTimes(1);
  });

  it.each(["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"])(
    "refuses a POST with Content-Type %s",
    async (contentType) => {
      const res = await post(JSON.stringify({ query: "{ me { id } }" }), {
        "content-type": contentType,
      });

      expect(res.status).toBe(415);
      expect(sessionAuth).not.toHaveBeenCalled();
    },
  );

  it("refuses a request with thousands of aliased register mutations", async () => {
    const fields = Array.from(
      { length: 2000 },
      (_, i) =>
        `r${i}: register(input: { name: "x", email: "u${i}@example.com", password: "password123" }) { id }`,
    ).join("\n");

    const res = await post({ query: `mutation { ${fields} }` });
    const json = await res.json();

    expect(json.data).toBeUndefined();
    expect(json.errors[0].message).toMatch(/Too many aliases/);
  });

  it("allows CORS only for the app's own origin", async () => {
    const own = await post({ query: "{ __typename }" }, { origin: "https://app.example" });
    expect(own.headers.get("access-control-allow-origin")).toBe("https://app.example");
    expect(own.headers.get("access-control-allow-credentials")).toBe("true");

    const foreign = await post({ query: "{ __typename }" }, { origin: "https://evil.example" });
    expect(foreign.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");
    expect(foreign.headers.get("access-control-allow-origin")).not.toBe("*");
  });

  it("answers a preflight without reflecting a foreign origin", async () => {
    const res = await OPTIONS(
      new NextRequest(ENDPOINT, {
        method: "OPTIONS",
        headers: {
          origin: "https://evil.example",
          "access-control-request-method": "POST",
        },
      }),
    );

    expect(res.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");
    expect(sessionAuth).not.toHaveBeenCalled();
  });

  it("does not serve GraphiQL in production", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    try {
      const production = await import("../route");
      const res = await production.GET(
        new NextRequest(ENDPOINT, { headers: { accept: "text/html" } }),
      );
      const body = await res.text();
      expect(body).not.toMatch(/graphiql/i);
    } finally {
      vi.unstubAllEnvs();
    }

    const res = await GET(new NextRequest(ENDPOINT, { headers: { accept: "text/html" } }));
    expect(await res.text()).toMatch(/graphiql/i);
  });
});
