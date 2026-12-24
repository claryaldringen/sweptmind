"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { registerSchema } from "@/lib/validators";
import { useTranslations } from "@/lib/i18n";

const RESET_PASSWORD = `
  mutation ResetPassword($token: String!, $password: String!) {
    resetPassword(token: $token, password: $password)
  }
`;

// Same rule as registration
const MIN_LENGTH = registerSchema.shape.password.minLength ?? 8;
const MAX_LENGTH = registerSchema.shape.password.maxLength ?? 128;

/** @param token the token from the e-mail, or null when the server found it invalid or expired */
export function ResetPasswordForm({ token }: { token: string | null }) {
  const { t } = useTranslations();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  if (!token || expired) {
    return (
      <div className="text-center">
        <h1 className="mb-3 text-[32px] font-bold">{t("auth.resetPasswordTitle")}</h1>
        <p className="text-destructive mb-8 text-sm">{t("auth.invalidResetToken")}</p>
        <Link
          href="/forgot-password"
          className="text-foreground text-sm font-medium underline underline-offset-4"
        >
          {t("auth.forgotPassword")}
        </Link>
      </div>
    );
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const formData = new FormData(e.currentTarget);
    const password = formData.get("password") as string;
    const confirmPassword = formData.get("confirmPassword") as string;

    if (password !== confirmPassword) return setError(t("auth.passwordsDoNotMatch"));
    if (password.length < MIN_LENGTH) return setError(t("validation.passwordTooShort"));
    if (password.length > MAX_LENGTH) return setError(t("validation.passwordTooLong"));

    setLoading(true);
    try {
      const res = await fetch("/api/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: RESET_PASSWORD, variables: { token, password } }),
      });
      // The endpoint's own limit answers 429 with a different body
      const json = res.status === 429 ? null : await res.json();
      const code = json ? json.errors?.[0]?.extensions?.code : "RATE_LIMITED";

      if (code === "INVALID_RESET_TOKEN") {
        setExpired(true);
      } else if (code === "RATE_LIMITED") {
        setError(t("passwordReset.tooManyRequests"));
      } else if (!res.ok || json?.errors) {
        setError(t("common.errorDescription"));
      } else {
        // The sign-in page confirms the change; every older session has just ended
        router.push("/login?reset=1");
        return;
      }
    } catch {
      setError(t("common.errorDescription"));
    }
    setLoading(false);
  }

  return (
    <>
      <h1 className="mb-2 text-center text-[32px] font-bold">{t("auth.resetPasswordTitle")}</h1>
      <p className="text-muted-foreground mb-8 text-center text-sm">
        {t("auth.resetPasswordDescription")}
      </p>

      <form onSubmit={onSubmit} className="space-y-4">
        {error && (
          <div className="bg-destructive/10 text-destructive rounded-lg px-4 py-3 text-sm">
            {error}
          </div>
        )}
        <div className="space-y-1.5">
          <label htmlFor="password" className="text-sm font-medium">
            {t("auth.newPassword")}
          </label>
          <div className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              className="h-11 pr-10"
              required
              autoFocus
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="text-muted-foreground hover:text-foreground absolute top-1/2 right-3 -translate-y-1/2 transition-colors"
              aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="confirmPassword" className="text-sm font-medium">
            {t("auth.confirmPassword")}
          </label>
          <Input
            id="confirmPassword"
            name="confirmPassword"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            className="h-11"
            required
          />
        </div>
        <Button type="submit" className="h-11 w-full text-base font-semibold" disabled={loading}>
          {loading ? t("auth.resettingPassword") : t("auth.resetPassword")}
        </Button>
      </form>
    </>
  );
}
