import { connection } from "next/server";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { services } from "@/infrastructure/container";

export default async function ForgotPasswordPage() {
  // Whether e-mail can be sent is a matter of the running server, not of the build
  await connection();
  return <ForgotPasswordForm available={services.passwordReset.isAvailable()} />;
}
