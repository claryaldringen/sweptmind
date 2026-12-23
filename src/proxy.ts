import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";

/**
 * Signed-in part of the app (everything under src/app/(app)): without a session the
 * visitor goes to the sign-in page and comes back afterwards. The layout of (app) checks
 * the session again — this is the first line, and it also keeps the session cookie fresh.
 */
export const proxy = auth((req) => {
  if (req.auth?.user) return NextResponse.next();

  const { pathname, search } = req.nextUrl;
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?callbackUrl=${encodeURIComponent(`${pathname}${search}`)}`;
  return NextResponse.redirect(url);
});

export const config = {
  // Every folder of src/app/(app) — src/lib/__tests__/proxy-matcher.test.ts fails when a
  // new one is missing here (Next.js needs the list as a literal)
  matcher: [
    "/context/:path*",
    "/lists/:path*",
    "/nearby/:path*",
    "/planned/:path*",
    "/search/:path*",
    "/settings/:path*",
    "/tags/:path*",
    "/tasks/:path*",
  ],
};
