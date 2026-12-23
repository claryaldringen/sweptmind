import type { Metadata } from "next";
import { cookies } from "next/headers";
import { auth } from "@/lib/auth";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { getRequestLocale } from "@/lib/i18n/server";
import { isValidChallenge, NATIVE_CHALLENGE_COOKIE } from "@/lib/native-login";
import { NativeLoginConfirm, NativeLoginSignIn } from "./native-login-client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Opened in the system browser by the native app (see src/lib/native-login.ts). */
export default async function NativeLoginCompletePage() {
  const dict = dictionaries[await getRequestLocale()];
  const t = dict.nativeLogin;
  const challenge = (await cookies()).get(NATIVE_CHALLENGE_COOKIE)?.value;
  const secret = process.env.AUTH_SECRET;

  let content: React.ReactNode;
  if (!isValidChallenge(challenge) || !secret) {
    content = <p className="text-sm">{t.expired}</p>;
  } else {
    const session = await auth();
    if (!session?.user?.id) {
      content = <NativeLoginSignIn hint={t.signingIn} buttonLabel={dict.auth.continueGoogle} />;
    } else {
      // No code yet: any app can open this page with its own challenge, so the code is
      // created only when the user confirms (POST /native-login/confirm)
      const { name, email } = session.user;
      const account = name && email ? `${name} (${email})` : (name ?? email ?? "");
      content = (
        <NativeLoginConfirm
          labels={{
            question: t.confirm.replace("{account}", account),
            hint: t.confirmHint,
            continue: t.continue,
            cancel: t.cancel,
            cancelled: t.cancelled,
            done: t.done,
            openApp: t.openApp,
            otherAccount: t.otherAccount,
            expired: t.expired,
            failed: t.failed,
          }}
        />
      );
    }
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
