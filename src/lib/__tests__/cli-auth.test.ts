import { describe, expect, it } from "vitest";
import { buildCliRedirect, isValidCliState, parseCliCallback } from "../cli-auth";
import { safeCallbackPath } from "../safe-redirect";

describe("parseCliCallback", () => {
  it("accepts loopback addresses with a port", () => {
    expect(parseCliCallback("http://127.0.0.1:51234/callback")?.toString()).toBe(
      "http://127.0.0.1:51234/callback",
    );
    expect(parseCliCallback("http://localhost:51234/callback")?.hostname).toBe("localhost");
  });

  it.each([
    "https://evil.example/callback",
    "http://evil.example:51234/callback",
    "http://127.0.0.1.evil.example:51234/callback",
    "http://localhost.evil.example:51234/callback",
    "http://127.0.0.1:51234@evil.example/callback",
    "http://user:pass@127.0.0.1:51234/callback",
    "http://evil.example#@127.0.0.1:51234/",
    "http://evil.example/?x=http://127.0.0.1:51234/",
    "https://127.0.0.1:51234/callback",
    "http://127.0.0.1/callback",
    "http://127.0.0.1:80/callback",
    "http://127.0.0.2:51234/callback",
    "http://0.0.0.0:51234/callback",
    "http://[::1]:51234/callback",
    "javascript:alert(1)",
    "com.sweptmind.app://auth",
    "//127.0.0.1:51234/callback",
    "/callback",
    "",
  ])("rejects %s", (value) => {
    expect(parseCliCallback(value)).toBeNull();
  });

  it("rejects non-strings", () => {
    expect(parseCliCallback(undefined)).toBeNull();
    expect(parseCliCallback(["http://127.0.0.1:51234/"])).toBeNull();
  });

  it("normalizes tricks that browsers would read as a loopback host anyway", () => {
    // "\" is a path separator for http URLs — the result is rebuilt from the parsed URL
    const url = parseCliCallback("http://127.0.0.1:51234\\@evil.example/");
    expect(url?.hostname).toBe("127.0.0.1");
    expect(url?.toString().startsWith("http://127.0.0.1:51234/")).toBe(true);
  });
});

describe("isValidCliState", () => {
  it("accepts a random base64url or hex state", () => {
    expect(isValidCliState("a".repeat(43))).toBe(true);
    expect(isValidCliState("AZaz09_-".repeat(8))).toBe(true);
  });

  it("rejects short, long or odd values", () => {
    expect(isValidCliState("short")).toBe(false);
    expect(isValidCliState("a".repeat(129))).toBe(false);
    expect(isValidCliState(`${"a".repeat(40)}&token=x`)).toBe(false);
    expect(isValidCliState(undefined)).toBe(false);
  });
});

describe("buildCliRedirect", () => {
  const callback = parseCliCallback("http://127.0.0.1:51234/callback?token=planted&x=1")!;
  const state = "s".repeat(43);

  it("adds the token and the state, replacing anything planted in the callback", () => {
    const url = new URL(buildCliRedirect(callback, state, { token: "sm_abc" }));
    expect(url.origin).toBe("http://127.0.0.1:51234");
    expect(url.searchParams.getAll("token")).toEqual(["sm_abc"]);
    expect(url.searchParams.get("state")).toBe(state);
    expect(url.searchParams.get("x")).toBe("1");
  });

  it("reports an error without a token", () => {
    const url = new URL(buildCliRedirect(callback, state, { error: "access_denied" }));
    expect(url.searchParams.get("token")).toBeNull();
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("state")).toBe(state);
  });
});

describe("safeCallbackPath", () => {
  it("keeps same-origin relative paths", () => {
    expect(safeCallbackPath("/planned")).toBe("/planned");
    expect(
      safeCallbackPath("/cli/auth?callback=http%3A%2F%2F127.0.0.1%3A5000%2Fcb&state=abc"),
    ).toBe("/cli/auth?callback=http%3A%2F%2F127.0.0.1%3A5000%2Fcb&state=abc");
    expect(safeCallbackPath("/lists/1?task=2#x")).toBe("/lists/1?task=2#x");
  });

  it.each([
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "/\\/evil.example",
    "\\\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "javascript:alert(1)",
    "planned",
    "",
  ])("rejects %j", (value) => {
    expect(safeCallbackPath(value)).toBeNull();
  });

  it("rejects non-strings", () => {
    expect(safeCallbackPath(undefined)).toBeNull();
    expect(safeCallbackPath(["/planned"])).toBeNull();
  });
});
