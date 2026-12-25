/**
 * Absolute URL on the app's public origin. Behind the reverse proxy the standalone server
 * sees its bind address in req.url (https://0.0.0.0:3005/…), so redirects must not use it.
 */
export function publicUrl(path: string, req: { url: string }): URL {
  return new URL(path, process.env.AUTH_URL || req.url);
}

/**
 * The app's public address from AUTH_URL without a trailing slash, for links sent out of
 * the app (e-mails). Never taken from a request – the Host header is the visitor's to
 * choose. null = AUTH_URL is missing or isn't an http(s) address.
 */
export function publicBaseUrl(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const value = env.AUTH_URL?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}
