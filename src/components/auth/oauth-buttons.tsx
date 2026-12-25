"use client";

import { useEffect, useSyncExternalStore } from "react";
import { signIn } from "next-auth/react";
import { toast } from "sonner";
import {
  closeSystemBrowser,
  isNativeApp,
  onAppUrlOpen,
  openInSystemBrowser,
} from "@sweptmind/native-bridge";
import { useTranslations } from "@/lib/i18n";
import {
  clearVerifier,
  createNativeLoginChallenge,
  readVerifier,
  storeVerifier,
  takeNativeLoginCode,
} from "@/lib/native-login-client";

const AFTER_SIGN_IN = "/onboarding";
const noSubscribe = () => () => {};

/** @param callbackUrl where to go after signing in on the web — a path on this site */
export function OAuthButtons({ callbackUrl }: { callbackUrl?: string }) {
  const { t } = useTranslations();
  // Google refuses OAuth inside an app's WebView — the app signs in through the system
  // browser and gets back a code (src/lib/native-login.ts)
  const native = useSyncExternalStore(noSubscribe, isNativeApp, () => false);

  useEffect(() => {
    if (!native) return;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    async function handleUrl(url: string) {
      const code = takeNativeLoginCode(url);
      const verifier = readVerifier();
      if (!code || !verifier) return;
      await closeSystemBrowser();
      const result = await signIn("native-code", { code, verifier, redirect: false });
      if (result?.ok && !result.error) {
        clearVerifier();
        // Full load on purpose: the session cookie is new, so the server layout and the
        // session/Apollo providers have to start over with it
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = AFTER_SIGN_IN;
      } else {
        toast.error(t("nativeLogin.failed"));
      }
    }

    onAppUrlOpen((url) => void handleUrl(url)).then((off) => {
      if (cancelled) off();
      else unsubscribe = off;
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [native, t]);

  async function handleGoogle() {
    if (!native) {
      signIn("google", { callbackUrl: callbackUrl ?? AFTER_SIGN_IN });
      return;
    }
    try {
      const { verifier, challenge } = await createNativeLoginChallenge();
      storeVerifier(verifier);
      await openInSystemBrowser(`${window.location.origin}/native-login?challenge=${challenge}`);
    } catch {
      toast.error(t("nativeLogin.failed"));
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        onClick={handleGoogle}
        className="border-border hover:bg-accent flex h-11 w-full items-center justify-center gap-3 rounded-lg border text-sm font-medium transition-colors"
      >
        <svg className="h-5 w-5" viewBox="0 0 24 24">
          <path
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
            fill="#4285F4"
          />
          <path
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            fill="#34A853"
          />
          <path
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            fill="#FBBC05"
          />
          <path
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            fill="#EA4335"
          />
        </svg>
        {t("auth.continueGoogle")}
      </button>
    </div>
  );
}
