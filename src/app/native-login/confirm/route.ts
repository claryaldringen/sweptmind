import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  createNativeLoginCode,
  isValidChallenge,
  NATIVE_CHALLENGE_COOKIE,
  NATIVE_REDIRECT_URL,
} from "@/lib/native-login";
import { isSameOriginRequest } from "@/lib/native-login-request";

function withoutChallenge(res: NextResponse): NextResponse {
  res.cookies.set(NATIVE_CHALLENGE_COOKIE, "", {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/native-login",
    maxAge: 0,
  });
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/**
 * The user pressed Continue on /native-login/complete: only now is the code created. Anyone
 * can open /native-login with a challenge of their own, so a browser that happens to be
 * signed in must not hand out a code by itself. The challenge is used up with it.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const challenge = req.cookies.get(NATIVE_CHALLENGE_COOKIE)?.value;
  const secret = process.env.AUTH_SECRET;
  if (!isValidChallenge(challenge) || !secret) {
    return NextResponse.json({ error: "Expired" }, { status: 400 });
  }
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const code = createNativeLoginCode(session.user.id, challenge, secret);
  return withoutChallenge(
    NextResponse.json({ url: `${NATIVE_REDIRECT_URL}?code=${encodeURIComponent(code)}` }),
  );
}

/** The user pressed Cancel: forget the challenge, no code is created. */
export function DELETE(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return withoutChallenge(NextResponse.json({ ok: true }));
}
