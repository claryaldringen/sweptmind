/**
 * Whether a request to confirm the native sign-in was sent by our own page. The cookies it
 * relies on are SameSite=Lax (not sent with a cross-site POST) — this is a second line: the
 * browser's own Sec-Fetch-Site verdict, and a header a plain cross-site form can't set.
 */
export function isSameOriginRequest(headers: { get(name: string): string | null }): boolean {
  const site = headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  return headers.get("x-sweptmind-native-login") === "1";
}
