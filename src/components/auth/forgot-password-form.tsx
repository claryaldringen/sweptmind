"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTranslations } from "@/lib/i18n";

const REQUEST_RESET = `
  mutation RequestPasswordReset($email: String!, $locale: String) {
    requestPasswordReset(email: $email, locale: $locale)
  }
`;

/** @param available false when the server can't send e-mail – then there is nothing to ask for */
export function ForgotPasswordForm({ available }: { available: boolean }) {
  const { t, locale } = useTranslations();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const email = new FormData(e.currentTarget).get("email") as string;

    try {
      const res = await fetch("/api/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: REQUEST_RESET, variables: { email, locale } }),
      });
      // The endpoint's own limit answers 429 with a different body
      const json = res.status === 429 ? null : await res.json();
      const code = json ? json.errors?.[0]?.extensions?.code : "RATE_LIMITED";

      if (code === "RATE_LIMITED") {
        setError(t("passwordReset.tooManyRequests"));
      } else if (code === "PASSWORD_RESET_UNAVAILABLE") {
        setError(t("passwordReset.unavailable"));
      } else if (code === "BAD_USER_INPUT") {
        setError(t("validation.invalidEmail"));
      } else if (!res.ok || json?.errors) {
        // The request didn't get through – none of these depend on whether the account exists
        setError(t("common.errorDescription"));
      } else {
        setSent(true);
      }
    } catch {
      setError(t("common.errorDescription"));
    }
    setLoading(false);
  }

  const backToLogin = (
    <Link
      href="/login"
      className="text-foreground text-sm font-medium underline underline-offset-4"
    >
      {t("auth.backToLogin")}
    </Link>
  );

  if (!available) {
    return (
      <div className="text-center">
        <h1 className="mb-3 text-[32px] font-bold">{t("auth.forgotPasswordTitle")}</h1>
        <p className="text-muted-foreground mb-8 text-sm">{t("passwordReset.unavailable")}</p>
        {backToLogin}
      </div>
    );
  }

  if (sent) {
    return (
      <div className="text-center">
        <h1 className="mb-3 text-[32px] font-bold">{t("auth.resetLinkSent")}</h1>
        <p className="text-muted-foreground mb-8 text-sm">{t("auth.resetLinkSentDescription")}</p>
        {backToLogin}
      </div>
    );
  }

  return (
    <>
      <h1 className="mb-2 text-center text-[32px] font-bold">{t("auth.forgotPasswordTitle")}</h1>
      <p className="text-muted-foreground mb-8 text-center text-sm">
        {t("auth.forgotPasswordDescription")}
      </p>

      <form onSubmit={onSubmit} className="space-y-4">
        {error && (
          <div className="bg-destructive/10 text-destructive rounded-lg px-4 py-3 text-sm">
            {error}
          </div>
        )}
        <div className="space-y-1.5">
          <label htmlFor="email" className="text-sm font-medium">
            {t("auth.email")}
          </label>
          <Input
            id="email"
            name="email"
            type="email"
            placeholder={t("auth.emailPlaceholder")}
            className="h-11"
            required
            autoFocus
          />
        </div>
        <Button type="submit" className="h-11 w-full text-base font-semibold" disabled={loading}>
          {loading ? t("auth.sendingResetLink") : t("auth.sendResetLink")}
        </Button>
      </form>

      <p className="mt-8 text-center">{backToLogin}</p>
    </>
  );
}
