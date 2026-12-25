import { GraphQLError } from "graphql";
import { z } from "zod";
import { builder } from "../builder";
import { registerSchema } from "@/lib/validators";
import { checkRateLimit } from "@/lib/rate-limit";
import { DEFAULT_LOCALE, resolveLocale } from "@/lib/i18n/locales";
import { normalizeEmail } from "@/domain/services/auth.service";

/** Reset e-mails asked for from one address, and for one account (whoever asks) */
const REQUEST_IP_LIMIT = { maxRequests: 10, windowMs: 15 * 60 * 1000 };
const REQUEST_EMAIL_LIMIT = { maxRequests: 3, windowMs: 60 * 60 * 1000 };
/** Attempts to use a reset link from one address */
const RESET_IP_LIMIT = { maxRequests: 10, windowMs: 15 * 60 * 1000 };

const emailSchema = z.string().trim().max(320).email();
// Same rule as the registration form – a password it accepts can also sign in
const passwordSchema = registerSchema.shape.password;

function rateLimited(): GraphQLError {
  return new GraphQLError("Too many requests, try again later", {
    extensions: { code: "RATE_LIMITED" },
  });
}

/**
 * Both mutations are for people who can't sign in, so they take no auth scope. Neither
 * says whether an account exists.
 */
builder.mutationField("requestPasswordReset", (t) =>
  t.boolean({
    description:
      "Sends a password reset link to the e-mail if an account has it. Always true – the answer does not say whether the account exists.",
    args: {
      email: t.arg.string({ required: true }),
      /** Language of the page, used when the account has none stored */
      locale: t.arg.string(),
    },
    resolve: (_root, args, ctx) => {
      if (!ctx.services.passwordReset.isAvailable()) {
        throw new GraphQLError("Password reset by e-mail is not available", {
          extensions: { code: "PASSWORD_RESET_UNAVAILABLE" },
        });
      }
      const email = emailSchema.safeParse(args.email);
      if (!email.success) {
        throw new GraphQLError("Invalid e-mail address", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }
      // Both limits count every request, whether or not the account exists
      const ipAllowed = checkRateLimit(`password-reset:ip:${ctx.clientIp}`, REQUEST_IP_LIMIT);
      const emailAllowed = checkRateLimit(
        `password-reset:email:${normalizeEmail(email.data)}`,
        REQUEST_EMAIL_LIMIT,
      );
      if (!ipAllowed || !emailAllowed) throw rateLimited();

      // Not awaited: looking the account up, storing the token and talking to the mail
      // server take a different time for an existing account than for an unknown one
      void ctx.services.passwordReset
        .requestReset(email.data, resolveLocale(args.locale, DEFAULT_LOCALE))
        .catch((err: unknown) => {
          // Only the kind of failure – never the address, the link or the server's reply
          // (nodemailer's `code` is a constant like EAUTH or ETIMEDOUT)
          const name = err instanceof Error ? err.name : "unknown error";
          const code = (err as { code?: unknown } | null)?.code;
          const kind =
            typeof code === "string" && /^[A-Z_]+$/.test(code) ? `${name} ${code}` : name;
          console.error(`[password-reset] sending the e-mail failed (${kind})`);
        });
      return true;
    },
  }),
);

builder.mutationField("resetPassword", (t) =>
  t.boolean({
    description: "Sets a new password with the token from the reset e-mail and uses the token up.",
    args: {
      token: t.arg.string({ required: true }),
      password: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) => {
      if (!checkRateLimit(`password-reset:use:${ctx.clientIp}`, RESET_IP_LIMIT)) {
        throw rateLimited();
      }
      const password = passwordSchema.safeParse(args.password);
      if (!password.success) {
        throw new GraphQLError("Password must have 8 to 128 characters", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }
      const done = await ctx.services.passwordReset.resetPassword(args.token, password.data);
      if (!done) {
        throw new GraphQLError("Invalid or expired token", {
          extensions: { code: "INVALID_RESET_TOKEN" },
        });
      }
      return true;
    },
  }),
);
