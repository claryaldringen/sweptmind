import { describe, expect, it, vi } from "vitest";
import { isJsonContentType, resolveRequestAuth } from "../request-auth";

function deps(overrides: Partial<Parameters<typeof resolveRequestAuth>[1]> = {}) {
  return {
    resolveApiToken: vi.fn().mockResolvedValue(null),
    getSessionUserId: vi.fn().mockResolvedValue(null),
    ...overrides,
  };
}

describe("resolveRequestAuth", () => {
  it("authenticates an API token without touching the session", async () => {
    const d = deps({
      resolveApiToken: vi.fn().mockResolvedValue({ userId: "user-1", tokenId: "tok-1" }),
    });
    const result = await resolveRequestAuth(new Headers({ authorization: "Bearer sm_abc" }), d);

    expect(result).toEqual({ userId: "user-1", viaApiToken: true, apiTokenId: "tok-1" });
    expect(d.resolveApiToken).toHaveBeenCalledTimes(1);
    expect(d.resolveApiToken).toHaveBeenCalledWith("sm_abc");
    expect(d.getSessionUserId).not.toHaveBeenCalled();
  });

  it("uses the session when there is no API token", async () => {
    const d = deps({ getSessionUserId: vi.fn().mockResolvedValue("user-2") });
    const result = await resolveRequestAuth(new Headers(), d);

    expect(result).toEqual({ userId: "user-2", viaApiToken: false, apiTokenId: null });
    expect(d.resolveApiToken).not.toHaveBeenCalled();
    expect(d.getSessionUserId).toHaveBeenCalledTimes(1);
  });

  it("falls back to the session for an unknown token and never marks it as a token request", async () => {
    const d = deps({ getSessionUserId: vi.fn().mockResolvedValue("user-2") });
    const result = await resolveRequestAuth(new Headers({ authorization: "Bearer sm_bad" }), d);

    expect(result).toEqual({ userId: "user-2", viaApiToken: false, apiTokenId: null });
  });

  it("is anonymous without either", async () => {
    const result = await resolveRequestAuth(new Headers({ authorization: "Bearer other" }), deps());
    expect(result).toEqual({ userId: null, viaApiToken: false, apiTokenId: null });
  });
});

describe("isJsonContentType", () => {
  it("accepts JSON with or without parameters", () => {
    expect(isJsonContentType("application/json")).toBe(true);
    expect(isJsonContentType("application/json; charset=utf-8")).toBe(true);
    expect(isJsonContentType("Application/JSON")).toBe(true);
  });

  it("rejects the content types a cross-site form can send", () => {
    expect(isJsonContentType("text/plain")).toBe(false);
    expect(isJsonContentType("application/x-www-form-urlencoded")).toBe(false);
    expect(isJsonContentType("multipart/form-data; boundary=x")).toBe(false);
    expect(isJsonContentType(null)).toBe(false);
    expect(isJsonContentType("")).toBe(false);
  });
});
