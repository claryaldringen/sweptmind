import { describe, expect, it } from "vitest";
import { checkSessionVersion, sessionVersion } from "../session-version";

const SECRET = "test-secret";

describe("sessionVersion", () => {
  it("is stable for the same password hash", () => {
    expect(sessionVersion("$2b$12$abc", SECRET)).toBe(sessionVersion("$2b$12$abc", SECRET));
  });

  it("changes when the password hash changes", () => {
    expect(sessionVersion("$2b$12$abc", SECRET)).not.toBe(sessionVersion("$2b$12$xyz", SECRET));
  });

  it("changes when an OAuth-only account gets a password", () => {
    expect(sessionVersion(null, SECRET)).not.toBe(sessionVersion("$2b$12$abc", SECRET));
    expect(sessionVersion(null, SECRET)).toBe(sessionVersion(undefined, SECRET));
  });

  it("does not expose the password hash", () => {
    expect(sessionVersion("$2b$12$abc", SECRET)).not.toContain("$2b$12$abc");
    expect(sessionVersion("$2b$12$abc", SECRET)).not.toBe(sessionVersion("$2b$12$abc", "other"));
  });
});

describe("checkSessionVersion", () => {
  const before = sessionVersion("old-hash", SECRET);
  const after = sessionVersion("new-hash", SECRET);

  it("keeps a session issued under the current password", () => {
    expect(checkSessionVersion(before, before, false)).toEqual({ valid: true, version: before });
  });

  it("rejects a session issued before the password changed", () => {
    expect(checkSessionVersion(before, after, false)).toEqual({ valid: false });
  });

  it("gives a fresh sign-in the current version", () => {
    expect(checkSessionVersion(undefined, after, true)).toEqual({ valid: true, version: after });
    expect(checkSessionVersion(before, after, true)).toEqual({ valid: true, version: after });
  });

  it("adopts tokens issued before versions existed", () => {
    expect(checkSessionVersion(undefined, after, false)).toEqual({ valid: true, version: after });
  });
});
