import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { buildCliRedirect, isValidCliState, parseCliCallback } from "@/lib/cli-auth";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { getRequestLocale } from "@/lib/i18n/server";
import { MAX_API_TOKENS_PER_USER } from "@/domain/entities/api-token";
import { CliAuthorize } from "./cli-authorize";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Opened in the browser by `sm login` (see src/lib/cli-auth.ts). Nothing happens on the
 * visit itself — the token is created only after the user presses the button, and it is
 * only ever sent to the CLI listening on this computer.
 */
export default async function CliAuthPage({
  searchParams,
}: {
  searchParams: Promise<{ callback?: string | string[]; state?: string | string[] }>;
}) {
  const params = await searchParams;
  const dict = dictionaries[await getRequestLocale()];
  const t = dict.cliAuth;

  const callback = parseCliCallback(params.callback);
  const state = params.state;

  let content: React.ReactNode;
  if (!callback || !isValidCliState(state)) {
    content = <p className="text-sm">{t.invalidRequest}</p>;
  } else {
    const session = await auth();
    if (!session?.user) {
      const returnUrl = `/cli/auth?${new URLSearchParams({ callback: callback.toString(), state })}`;
      redirect(`/login?callbackUrl=${encodeURIComponent(returnUrl)}`);
    }

    const user = session.user.email ?? session.user.name ?? "";
    content = (
      <CliAuthorize
        callback={callback.toString()}
        state={state}
        cancelHref={buildCliRedirect(callback, state, { error: "access_denied" })}
        labels={{
          confirm: t.confirm.replace("{user}", user),
          description: t.description,
          authorize: t.authorize,
          authorizing: t.authorizing,
          cancel: t.cancel,
          failed: t.failed,
          redirecting: t.redirecting,
          limitReached: dict.apiTokens.limitReached.replace(
            "{max}",
            String(MAX_API_TOKENS_PER_USER),
          ),
        }}
      />
    );
  }

  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col items-center gap-4 text-center">
        <h1 className="text-xl font-semibold">{t.title}</h1>
        {content}
      </div>
    </div>
  );
}
