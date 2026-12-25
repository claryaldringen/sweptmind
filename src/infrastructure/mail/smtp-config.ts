import { z } from "zod";

export interface SmtpConfig {
  host: string;
  port: number;
  /** TLS from the first byte (port 465); otherwise STARTTLS when the server offers it */
  secure: boolean;
  auth: { user: string; pass: string } | null;
  /** Sender, e.g. `SweptMind <noreply@sweptmind.com>` */
  from: string;
}

const schema = z
  .object({
    SMTP_HOST: z.string().min(1),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: z.enum(["true", "false"]).optional(),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    MAIL_FROM: z.string().regex(/^[^\r\n]*@[^\r\n]+$/, "must contain an e-mail address"),
  })
  .refine((env) => !env.SMTP_USER === !env.SMTP_PASSWORD, {
    path: ["SMTP_PASSWORD"],
    message: "SMTP_USER and SMTP_PASSWORD go together",
  });

/** pm2's env loader keeps a literal backslash-n at the end of a value. */
const clean = (value: string | undefined) => value?.replace(/\\n$/, "").trim() || undefined;

/**
 * The one place that reads SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD
 * and MAIL_FROM. null = no mail: nothing set (silently) or something set wrongly (with a
 * warning naming the variables, never their values). Never throws.
 */
export function readSmtpConfig(
  env: Record<string, string | undefined> = process.env,
): SmtpConfig | null {
  const raw = {
    SMTP_HOST: clean(env.SMTP_HOST),
    SMTP_PORT: clean(env.SMTP_PORT),
    SMTP_SECURE: clean(env.SMTP_SECURE)?.toLowerCase(),
    SMTP_USER: clean(env.SMTP_USER),
    SMTP_PASSWORD: clean(env.SMTP_PASSWORD),
    MAIL_FROM: clean(env.MAIL_FROM),
  };
  if (Object.values(raw).every((value) => value === undefined)) return null;

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
    console.warn(
      `[mail] SMTP is not configured properly (${fields.join(", ")}) – no e-mail will be sent`,
    );
    return null;
  }
  const { data } = parsed;
  return {
    host: data.SMTP_HOST,
    port: data.SMTP_PORT,
    secure: data.SMTP_SECURE ? data.SMTP_SECURE === "true" : data.SMTP_PORT === 465,
    auth:
      data.SMTP_USER && data.SMTP_PASSWORD
        ? { user: data.SMTP_USER, pass: data.SMTP_PASSWORD }
        : null,
    from: data.MAIL_FROM,
  };
}
