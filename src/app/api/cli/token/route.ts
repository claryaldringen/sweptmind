import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { services } from "@/infrastructure/container";
import { ApiTokenLimitError } from "@/domain/services/api-token.service";
import { buildCliRedirect, isValidCliState, parseCliCallback } from "@/lib/cli-auth";
import { publicUrl } from "@/lib/public-url";
import { rateLimit } from "@/lib/rate-limit";

/**
 * POST /api/cli/token — the "Authorize" button of /cli/auth: creates an API token for the
 * signed-in user and returns the address of the CLI's loopback listener with the token
 * and the CLI's `state`. Only a loopback callback is accepted, so the token cannot be
 * sent anywhere but to this computer.
 */
export async function POST(request: NextRequest) {
  // Only the app's own page may call this: JSON (no cross-site form can send it) from our origin
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "invalid_request" }, { status: 415 });
  }
  if (request.headers.get("origin") !== publicUrl("/", request).origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "not_authenticated" }, { status: 401 });
  }

  const limited = rateLimit(request, {
    maxRequests: 10,
    windowMs: 10 * 60 * 1000,
    key: `cli-token:${session.user.id}`,
  });
  if (limited) return limited;

  const body: unknown = await request.json().catch(() => null);
  const { callback: rawCallback, state } = (body ?? {}) as { callback?: unknown; state?: unknown };
  const callback = parseCliCallback(rawCallback);
  if (!callback || !isValidCliState(state)) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  try {
    const { rawToken } = await services.apiToken.createToken(session.user.id, "CLI");
    return NextResponse.json(
      { redirectUrl: buildCliRedirect(callback, state, { token: rawToken }) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof ApiTokenLimitError) {
      return NextResponse.json({ error: "token_limit" }, { status: 409 });
    }
    throw err;
  }
}
