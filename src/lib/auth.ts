import NextAuth from "next-auth";
import type { DefaultSession } from "next-auth";
import Google from "next-auth/providers/google";
import { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { db } from "@/server/db";
import { users, accounts, verificationTokens } from "@/server/db/schema/auth";
import { services } from "@/infrastructure/container";
import { verifyNativeLoginCode } from "@/lib/native-login";
import { checkRateLimit, getClientIp, resetRateLimit } from "@/lib/rate-limit";
import { checkSessionVersion, sessionVersion } from "@/lib/session-version";
import { PASSWORD_MAX_LENGTH } from "@/lib/validators";

declare module "next-auth" {
  interface User {
    onboardingCompleted?: boolean;
  }
  interface Session {
    user: {
      id: string;
      onboardingCompleted?: boolean;
    } & DefaultSession["user"];
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    onboardingCompleted?: boolean;
    /** Fingerprint of the password the session was issued under (src/lib/session-version.ts) */
    sv?: string;
  }
}

// The e2e suite signs in from one address many times per run, against the dev server
const isDevelopment = process.env.NODE_ENV === "development";

/** Password guessing: attempts per address and per account (the latter only failed ones) */
const LOGIN_IP_LIMIT = { maxRequests: isDevelopment ? 1000 : 30, windowMs: 15 * 60 * 1000 };
const LOGIN_EMAIL_LIMIT = { maxRequests: isDevelopment ? 1000 : 10, windowMs: 15 * 60 * 1000 };

/** The sign-in form shows "too many attempts" for this code instead of "wrong password". */
class TooManyAttemptsError extends CredentialsSignin {
  code = "rate_limited";
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  basePath: "/api/auth",
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    verificationTokensTable: verificationTokens,
  }),
  session: { strategy: "jwt" },
  pages: {
    signIn: "/login",
  },
  providers: [
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      checks: ["state"],
    }),
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, request) {
        const email = credentials?.email;
        const password = credentials?.password;
        if (typeof email !== "string" || typeof password !== "string") return null;
        if (!email || !password || password.length > PASSWORD_MAX_LENGTH) return null;

        const emailKey = `login:email:${email.trim().toLowerCase()}`;
        const ipAllowed = checkRateLimit(
          `login:ip:${getClientIp(request.headers)}`,
          LOGIN_IP_LIMIT,
        );
        const emailAllowed = checkRateLimit(emailKey, LOGIN_EMAIL_LIMIT);
        if (!ipAllowed || !emailAllowed) throw new TooManyAttemptsError();

        const user = await services.auth.authenticate(email, password);

        if (!user) return null;

        // Only failed attempts count against the account
        resetRateLimit(emailKey, LOGIN_EMAIL_LIMIT);

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          image: user.image,
        };
      },
    }),
    // The native app signs in through the system browser and trades the code it gets back
    // for a session (see src/lib/native-login.ts)
    Credentials({
      id: "native-code",
      credentials: {
        code: { label: "Code", type: "text" },
        verifier: { label: "Verifier", type: "text" },
      },
      async authorize(credentials) {
        const secret = process.env.AUTH_SECRET;
        if (typeof credentials?.code !== "string" || typeof credentials?.verifier !== "string") {
          return null;
        }
        if (!secret) return null;

        const userId = verifyNativeLoginCode(credentials.code, credentials.verifier, secret);
        if (!userId) return null;
        const user = await services.user.getById(userId);
        if (!user) return null;

        return { id: user.id, name: user.name, email: user.email, image: user.image };
      },
    }),
  ],
  events: {
    async createUser({ user }) {
      if (user.id) {
        await services.onboarding.setUpNewUser(user.id);
      }
    },
  },
  callbacks: {
    async jwt({ token, user, trigger }) {
      if (user) {
        token.id = user.id;
      }
      if (!token.id) return token;

      // Every use of a session re-checks the account: a deleted account or a password
      // changed since the token was issued ends the session (returning null clears it).
      let dbUser;
      try {
        dbUser = await services.user.getById(token.id as string);
      } catch (err) {
        // The database is unreachable — nothing else works either; don't sign everyone out
        console.error("[auth] session check failed:", err);
        return token;
      }
      if (!dbUser) return null;

      const isSignIn = !!user || trigger === "signIn" || trigger === "signUp";
      const check = checkSessionVersion(
        typeof token.sv === "string" ? token.sv : undefined,
        sessionVersion(dbUser.hashedPassword, process.env.AUTH_SECRET ?? ""),
        isSignIn,
      );
      if (!check.valid) return null;
      token.sv = check.version;

      if (isSignIn || trigger === "update") {
        token.onboardingCompleted = dbUser.onboardingCompleted;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.id) {
        session.user.id = token.id as string;
        session.user.onboardingCompleted = token.onboardingCompleted as boolean;
      }
      return session;
    },
  },
});
