import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { publicUrl } from "@/lib/public-url";
import {
  createGcalOAuthState,
  GCAL_STATE_COOKIE,
  GCAL_STATE_MAX_AGE_S,
} from "@/lib/google-calendar-oauth-state";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { state, cookieValue } = createGcalOAuthState(session.user.id);

  const params = new URLSearchParams({
    client_id: process.env.AUTH_GOOGLE_ID!,
    redirect_uri: `${process.env.AUTH_URL}/api/google-calendar/callback`,
    response_type: "code",
    scope: "https://www.googleapis.com/auth/calendar.events",
    access_type: "offline",
    prompt: "consent",
    state,
  });

  const res = NextResponse.redirect(
    `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
  );
  res.cookies.set(GCAL_STATE_COOKIE, cookieValue, {
    httpOnly: true,
    // Plain http only in local development, where a Secure cookie would not come back
    secure: publicUrl("/", req).protocol === "https:",
    sameSite: "lax", // survives the redirect back from Google
    path: "/api/google-calendar",
    maxAge: GCAL_STATE_MAX_AGE_S,
  });
  return res;
}
