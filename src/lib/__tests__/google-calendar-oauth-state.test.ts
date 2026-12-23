import { describe, expect, it } from "vitest";
import { createGcalOAuthState, verifyGcalOAuthState } from "../google-calendar-oauth-state";

describe("Google Calendar OAuth state", () => {
  it("creates a random state that does not contain the user id", () => {
    const a = createGcalOAuthState("user-1");
    const b = createGcalOAuthState("user-1");
    expect(a.state).toMatch(/^[a-f0-9]{64}$/);
    expect(a.state).not.toBe(b.state);
    expect(a.state).not.toContain("user-1");
  });

  it("accepts the state it issued for the signed-in user", () => {
    const { state, cookieValue } = createGcalOAuthState("user-1");
    expect(verifyGcalOAuthState({ state, cookieValue, sessionUserId: "user-1" })).toBe(true);
  });

  it("rejects a state that does not match the cookie", () => {
    const { cookieValue } = createGcalOAuthState("user-1");
    const other = createGcalOAuthState("user-1");
    expect(verifyGcalOAuthState({ state: other.state, cookieValue, sessionUserId: "user-1" })).toBe(
      false,
    );
  });

  it("rejects when another user is signed in than the one who started the flow", () => {
    const { state, cookieValue } = createGcalOAuthState("user-1");
    expect(verifyGcalOAuthState({ state, cookieValue, sessionUserId: "user-2" })).toBe(false);
  });

  it("rejects the old scheme where the state was the user id", () => {
    expect(
      verifyGcalOAuthState({ state: "user-1", cookieValue: undefined, sessionUserId: "user-1" }),
    ).toBe(false);
    expect(
      verifyGcalOAuthState({ state: "user-1", cookieValue: "user-1", sessionUserId: "user-1" }),
    ).toBe(false);
    expect(
      verifyGcalOAuthState({
        state: "user-1",
        cookieValue: "user-1.user-1",
        sessionUserId: "user-1",
      }),
    ).toBe(false);
  });

  it("rejects missing pieces", () => {
    const { state, cookieValue } = createGcalOAuthState("user-1");
    expect(verifyGcalOAuthState({ state: null, cookieValue, sessionUserId: "user-1" })).toBe(false);
    expect(verifyGcalOAuthState({ state, cookieValue: null, sessionUserId: "user-1" })).toBe(false);
    expect(verifyGcalOAuthState({ state, cookieValue, sessionUserId: null })).toBe(false);
  });
});
