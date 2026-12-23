import { randomBytes, timingSafeEqual } from "node:crypto";

export const CALLBACK_PATH = "/callback";

export type CallbackResult =
  | { kind: "token"; token: string }
  | { kind: "denied" }
  | { kind: "invalid"; reason: string }
  /** Not the callback at all (favicon, a port scanner…) — keep waiting */
  | { kind: "ignored" };

/** Random value the browser must bring back, so nothing else can hand the CLI a token. */
export function createState(): string {
  return randomBytes(32).toString("base64url");
}

function sameState(received: string | null, expected: string): boolean {
  if (!received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Decides what a request to the loopback listener means. */
export function readCallback(
  requestUrl: string | undefined,
  expectedState: string,
): CallbackResult {
  let url: URL;
  try {
    url = new URL(requestUrl ?? "", "http://127.0.0.1");
  } catch {
    return { kind: "ignored" };
  }
  if (url.pathname !== CALLBACK_PATH) return { kind: "ignored" };

  // Without our state the request did not come from the sign-in we started —
  // refuse it but keep waiting for the real one
  if (!sameState(url.searchParams.get("state"), expectedState)) {
    return { kind: "invalid", reason: "state mismatch" };
  }

  if (url.searchParams.get("error")) return { kind: "denied" };

  const token = url.searchParams.get("token");
  if (!token || !/^sm_[a-f0-9]{64}$/.test(token)) {
    return { kind: "invalid", reason: "no token received" };
  }
  return { kind: "token", token };
}
