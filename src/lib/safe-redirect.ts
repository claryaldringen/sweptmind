/**
 * A path on this site that is safe to send the user to after signing in, or null.
 * Only same-origin relative paths pass — anything that a browser could read as another
 * site ("//evil.com", "/\evil.com", "https://…") is refused, so `callbackUrl` cannot be
 * used as an open redirect.
 */
export function safeCallbackPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 2000) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  // Browsers treat "\" like "/" and drop tabs/newlines — "/\evil.com" would leave the site
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null;

  const base = "http://callback.invalid";
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  if (url.origin !== base) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}
