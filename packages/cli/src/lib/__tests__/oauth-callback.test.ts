import { describe, expect, it } from "vitest";
import { createState, readCallback } from "../oauth-callback";

const state = createState();
const token = `sm_${"a".repeat(64)}`;

describe("createState", () => {
  it("is random and URL-safe", () => {
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(createState()).not.toBe(state);
  });
});

describe("readCallback", () => {
  it("accepts a token that comes with our state", () => {
    expect(readCallback(`/callback?token=${token}&state=${state}`, state)).toEqual({
      kind: "token",
      token,
    });
  });

  it("refuses a token without the state or with a wrong one", () => {
    expect(readCallback(`/callback?token=${token}`, state).kind).toBe("invalid");
    expect(readCallback(`/callback?token=${token}&state=${createState()}`, state).kind).toBe(
      "invalid",
    );
    expect(readCallback(`/callback?token=${token}&state=`, state).kind).toBe("invalid");
  });

  it("reports a cancelled sign-in", () => {
    expect(readCallback(`/callback?error=access_denied&state=${state}`, state)).toEqual({
      kind: "denied",
    });
  });

  it("does not take a cancellation without our state for real", () => {
    expect(readCallback(`/callback?error=access_denied`, state).kind).toBe("invalid");
  });

  it("refuses something that is not an API token", () => {
    expect(readCallback(`/callback?token=nope&state=${state}`, state).kind).toBe("invalid");
    expect(readCallback(`/callback?state=${state}`, state).kind).toBe("invalid");
  });

  it("ignores other requests", () => {
    expect(readCallback("/favicon.ico", state)).toEqual({ kind: "ignored" });
    expect(readCallback(`/?token=${token}&state=${state}`, state)).toEqual({ kind: "ignored" });
    expect(readCallback(undefined, state)).toEqual({ kind: "ignored" });
  });
});
