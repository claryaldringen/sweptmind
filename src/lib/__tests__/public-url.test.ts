import { describe, expect, it } from "vitest";
import { publicBaseUrl } from "../public-url";

describe("publicBaseUrl", () => {
  it("vrátí adresu z AUTH_URL bez lomítka na konci", () => {
    expect(publicBaseUrl({ AUTH_URL: "https://sweptmind.com" })).toBe("https://sweptmind.com");
    expect(publicBaseUrl({ AUTH_URL: " https://sweptmind.com/ " })).toBe("https://sweptmind.com");
    expect(publicBaseUrl({ AUTH_URL: "http://localhost:3000" })).toBe("http://localhost:3000");
    expect(publicBaseUrl({ AUTH_URL: "https://example.com/app/" })).toBe("https://example.com/app");
  });

  it("bez AUTH_URL nebo s nesmyslnou hodnotou vrátí null", () => {
    expect(publicBaseUrl({})).toBeNull();
    expect(publicBaseUrl({ AUTH_URL: "" })).toBeNull();
    expect(publicBaseUrl({ AUTH_URL: "sweptmind.com" })).toBeNull();
    expect(publicBaseUrl({ AUTH_URL: "javascript:alert(1)" })).toBeNull();
  });
});
