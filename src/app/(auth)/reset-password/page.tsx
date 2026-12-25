import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { services } from "@/infrastructure/container";

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  // A link that no longer works is said right away, not after typing a new password
  const valid = typeof token === "string" && (await services.passwordReset.isTokenValid(token));
  return <ResetPasswordForm token={valid ? token : null} />;
}
