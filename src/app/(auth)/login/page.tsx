import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/login-form";
import { safeCallbackPath } from "@/lib/safe-redirect";
import { services } from "@/infrastructure/container";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to your SweptMind account.",
  robots: { index: true, follow: true },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string | string[]; reset?: string | string[] }>;
}) {
  const params = await searchParams;
  // Only a path on this site is honoured — never an address elsewhere (open redirect)
  const callbackUrl = safeCallbackPath(params.callbackUrl);
  return (
    <LoginForm
      callbackUrl={callbackUrl ?? undefined}
      passwordResetAvailable={services.passwordReset.isAvailable()}
      passwordWasReset={params.reset === "1"}
    />
  );
}
