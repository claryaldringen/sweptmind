/**
 * `sm login`: the CLI listens on a loopback port, opens /cli/auth in the browser with
 * that address and a random `state`, and after the user confirms, the browser is sent
 * back to the CLI with a new API token and the same `state`.
 */

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);
const STATE_RE = /^[A-Za-z0-9_-]{32,128}$/;

/**
 * The CLI's callback address, or null when it is anything but plain http on this
 * computer — a token must never be sent to another machine.
 */
export function parseCliCallback(value: unknown): URL | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 500) return null;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== "http:") return null;
  if (!LOOPBACK_HOSTS.has(url.hostname)) return null;
  if (url.username || url.password) return null;
  // The CLI listens on a random unprivileged port
  const port = Number(url.port);
  if (!url.port || !Number.isInteger(port) || port < 1024 || port > 65535) return null;

  url.hash = "";
  return url;
}

export function isValidCliState(value: unknown): value is string {
  return typeof value === "string" && STATE_RE.test(value);
}

/** Callback address with the result of the sign-in for the CLI. */
export function buildCliRedirect(
  callback: URL,
  state: string,
  result: { token: string } | { error: string },
): string {
  const url = new URL(callback.toString());
  url.searchParams.delete("token");
  url.searchParams.delete("error");
  url.searchParams.set("state", state);
  if ("token" in result) url.searchParams.set("token", result.token);
  else url.searchParams.set("error", result.error);
  return url.toString();
}
