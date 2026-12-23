import { describe, it, expect } from "vitest";
import { isSameOriginRequest } from "../native-login-request";

const headers = (values: Record<string, string>) => new Headers(values);

describe("isSameOriginRequest", () => {
  it("pustí požadavek vlastní stránky", () => {
    expect(
      isSameOriginRequest(
        headers({ "sec-fetch-site": "same-origin", "x-sweptmind-native-login": "1" }),
      ),
    ).toBe(true);
  });

  it("pustí prohlížeč, který Sec-Fetch-Site neposílá", () => {
    expect(isSameOriginRequest(headers({ "x-sweptmind-native-login": "1" }))).toBe(true);
  });

  it("odmítne požadavek z cizího webu nebo bez vlastní hlavičky", () => {
    expect(
      isSameOriginRequest(
        headers({ "sec-fetch-site": "cross-site", "x-sweptmind-native-login": "1" }),
      ),
    ).toBe(false);
    expect(
      isSameOriginRequest(
        headers({ "sec-fetch-site": "same-site", "x-sweptmind-native-login": "1" }),
      ),
    ).toBe(false);
    expect(isSameOriginRequest(headers({ "sec-fetch-site": "same-origin" }))).toBe(false);
    expect(isSameOriginRequest(headers({}))).toBe(false);
  });
});
