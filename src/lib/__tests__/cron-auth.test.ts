import { describe, expect, it } from "vitest";
import { isCronAuthorized } from "../cron-auth";
import { safeEqual } from "../safe-compare";

describe("isCronAuthorized", () => {
  it("accepts the configured secret", () => {
    expect(isCronAuthorized("Bearer s3cret", "s3cret")).toBe(true);
  });

  it("rejects a wrong or missing header", () => {
    expect(isCronAuthorized("Bearer nope", "s3cret")).toBe(false);
    expect(isCronAuthorized("s3cret", "s3cret")).toBe(false);
    expect(isCronAuthorized(null, "s3cret")).toBe(false);
    expect(isCronAuthorized("", "s3cret")).toBe(false);
  });

  it("fails closed when the secret is not configured", () => {
    expect(isCronAuthorized("Bearer undefined", undefined)).toBe(false);
    expect(isCronAuthorized("Bearer ", "")).toBe(false);
    expect(isCronAuthorized("Bearer undefined", "")).toBe(false);
  });

  it("reads CRON_SECRET from the environment by default", () => {
    const original = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      expect(isCronAuthorized("Bearer undefined")).toBe(false);
      process.env.CRON_SECRET = "from-env";
      expect(isCronAuthorized("Bearer from-env")).toBe(true);
    } finally {
      if (original === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = original;
    }
  });
});

describe("safeEqual", () => {
  it("compares strings of any length", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });
});
