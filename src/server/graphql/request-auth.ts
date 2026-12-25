/** Who is making the request, resolved once per request and shared by everything after. */
export interface RequestAuth {
  userId: string | null;
  /** Authenticated with an API token (CLI, MCP) rather than the browser session */
  viaApiToken: boolean;
  /** Id of that API token, null for session requests */
  apiTokenId: string | null;
}

export interface RequestAuthDeps {
  resolveApiToken(rawToken: string): Promise<{ userId: string; tokenId: string } | null>;
  getSessionUserId(): Promise<string | null>;
}

const API_TOKEN_PREFIX = "Bearer sm_";

export async function resolveRequestAuth(
  headers: Headers,
  deps: RequestAuthDeps,
): Promise<RequestAuth> {
  // API token first (Authorization: Bearer sm_...)
  const authHeader = headers.get("authorization");
  if (authHeader?.startsWith(API_TOKEN_PREFIX)) {
    const resolved = await deps.resolveApiToken(authHeader.slice("Bearer ".length));
    if (resolved) {
      return { userId: resolved.userId, viaApiToken: true, apiTokenId: resolved.tokenId };
    }
  }

  // Fall back to the browser session
  const userId = await deps.getSessionUserId();
  return { userId, viaApiToken: false, apiTokenId: null };
}

/**
 * CSRF hardening: a cross-site form can only POST urlencoded, multipart or text/plain
 * bodies without a preflight. Every client of ours (Apollo, the CLI, the native WebView)
 * sends JSON.
 */
export function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const mediaType = contentType.split(";")[0].trim().toLowerCase();
  return mediaType === "application/json" || mediaType === "application/graphql-response+json";
}
