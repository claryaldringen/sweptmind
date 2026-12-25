import { GraphQLError } from "graphql";
import { builder } from "../builder";
import { UserRef } from "./refs";
import { registerInputSchema } from "@/lib/graphql-validators";
import { checkRateLimit } from "@/lib/rate-limit";

/**
 * New accounts per IP address — on top of the per-request limit of the endpoint.
 * The e2e suite registers an account on every run, against the dev server.
 */
const REGISTER_LIMIT = {
  maxRequests: process.env.NODE_ENV === "development" ? 1000 : 5,
  windowMs: 60 * 60 * 1000,
};

const RegisterInput = builder.inputType("RegisterInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    email: t.string({ required: true }),
    password: t.string({ required: true }),
  }),
});

builder.mutationField("register", (t) =>
  t.field({
    type: UserRef,
    args: { input: t.arg({ type: RegisterInput, required: true }) },
    resolve: async (_root, args, ctx) => {
      if (!checkRateLimit(`register:${ctx.clientIp}`, REGISTER_LIMIT)) {
        throw new GraphQLError("Too many registrations, try again later", {
          extensions: { code: "RATE_LIMITED" },
        });
      }
      const input = registerInputSchema.parse(args.input);
      let user;
      try {
        user = await ctx.services.auth.register(input.name, input.email, input.password);
      } catch {
        throw new GraphQLError("Registration failed");
      }
      await ctx.services.onboarding.setUpNewUser(user.id);
      return user;
    },
  }),
);
