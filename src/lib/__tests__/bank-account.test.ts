import { describe, it, expect } from "vitest";
import { formatIban } from "../bank-account";

describe("formatIban", () => {
  it("rozdělí IBAN po čtyřech znacích", () => {
    expect(formatIban("CZ6508000000192000145399")).toBe("CZ65 0800 0000 1920 0014 5399");
    expect(formatIban("CZ65 0800 0000 1920 0014 5399")).toBe("CZ65 0800 0000 1920 0014 5399");
  });
});
