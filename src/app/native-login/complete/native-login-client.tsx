"use client";

import { useEffect, useState } from "react";
import { signIn, signOut } from "next-auth/react";
import { Button } from "@/components/ui/button";

const COMPLETE_PATH = "/native-login/complete";
const CONFIRM_PATH = "/native-login/confirm";
const CONFIRM_HEADERS = { "X-SweptMind-Native-Login": "1" };

/** No session in this browser yet — go straight to Google. */
export function NativeLoginSignIn({ hint, buttonLabel }: { hint: string; buttonLabel: string }) {
  useEffect(() => {
    signIn("google", { redirectTo: COMPLETE_PATH });
  }, []);

  return (
    <>
      <p className="text-muted-foreground text-sm">{hint}</p>
      <Button onClick={() => signIn("google", { redirectTo: COMPLETE_PATH })}>{buttonLabel}</Button>
    </>
  );
}

export interface NativeLoginConfirmLabels {
  question: string;
  hint: string;
  continue: string;
  cancel: string;
  cancelled: string;
  done: string;
  openApp: string;
  otherAccount: string;
  expired: string;
  failed: string;
}

type State =
  | { step: "ask"; error?: string }
  | { step: "working" }
  | { step: "done"; href: string }
  | { step: "cancelled" };

/**
 * Signed in — ask before handing a code to the app. The page can be opened by any app with
 * its own challenge, so the code is created only after the user confirms (POST), never on load.
 */
export function NativeLoginConfirm({ labels }: { labels: NativeLoginConfirmLabels }) {
  const [state, setState] = useState<State>({ step: "ask" });

  const handleContinue = async () => {
    setState({ step: "working" });
    try {
      const res = await fetch(CONFIRM_PATH, { method: "POST", headers: CONFIRM_HEADERS });
      if (res.status === 400) {
        setState({ step: "ask", error: labels.expired });
        return;
      }
      const data: { url?: unknown } = res.ok ? await res.json() : {};
      if (typeof data.url !== "string") {
        setState({ step: "ask", error: labels.failed });
        return;
      }
      setState({ step: "done", href: data.url });
      window.location.href = data.url;
    } catch {
      setState({ step: "ask", error: labels.failed });
    }
  };

  const handleCancel = async () => {
    setState({ step: "cancelled" });
    await fetch(CONFIRM_PATH, { method: "DELETE", headers: CONFIRM_HEADERS }).catch(() => {});
  };

  if (state.step === "cancelled") {
    return <p className="text-sm">{labels.cancelled}</p>;
  }

  if (state.step === "done") {
    // The button covers a blocked automatic redirect
    return (
      <>
        <p className="text-sm">{labels.done}</p>
        <Button asChild>
          <a href={state.href}>{labels.openApp}</a>
        </Button>
      </>
    );
  }

  const working = state.step === "working";
  return (
    <>
      <p className="text-sm font-medium">{labels.question}</p>
      <p className="text-muted-foreground text-xs">{labels.hint}</p>
      {state.step === "ask" && state.error && <p className="text-sm text-red-500">{state.error}</p>}
      <div className="flex gap-2">
        <Button variant="outline" onClick={handleCancel} disabled={working}>
          {labels.cancel}
        </Button>
        <Button onClick={handleContinue} disabled={working}>
          {labels.continue}
        </Button>
      </div>
      <Button
        variant="ghost"
        size="sm"
        disabled={working}
        onClick={() => signOut({ redirectTo: COMPLETE_PATH })}
      >
        {labels.otherAccount}
      </Button>
    </>
  );
}
