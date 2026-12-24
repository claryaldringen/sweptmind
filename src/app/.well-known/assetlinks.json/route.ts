import { buildAssetLinks } from "@/lib/app-links";

// The fingerprints come from the environment of the running server, not of the build
export const dynamic = "force-dynamic";

/**
 * Digital Asset Links for Android App Links: Android downloads this file (no redirects,
 * application/json) to verify that https://sweptmind.com links may open in the app.
 */
export function GET() {
  return Response.json(buildAssetLinks(process.env.ANDROID_APP_LINKS_SHA256), {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
