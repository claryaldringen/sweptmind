import { createYoga, type Plugin } from "graphql-yoga";
import { useDepthLimit } from "@envelop/depth-limit";
import { schema } from "@/server/graphql/schema";
import { createContext } from "@/server/graphql/context";
import { createQueryLimitsRule } from "@/server/graphql/query-limits";
import { maskError } from "@/server/graphql/mask-error";
import { createIdempotencyPlugin } from "@/server/graphql/idempotency-plugin";
import {
  isJsonContentType,
  resolveRequestAuth,
  type RequestAuth,
} from "@/server/graphql/request-auth";
import { NextRequest, NextResponse } from "next/server";
import { getClientIp, rateLimit } from "@/lib/rate-limit";
import { auth } from "@/lib/auth";
import { publicUrl } from "@/lib/public-url";
import { services } from "@/infrastructure/container";

const isProduction = process.env.NODE_ENV === "production";

/** What the route hands to Yoga for each request (resolved once, before the rate limit). */
interface ServerContext {
  auth: RequestAuth;
  clientIp: string;
}

const queryLimitsRule = createQueryLimitsRule();

/** One request must not carry thousands of fields or aliased mutations. */
const queryLimitsPlugin: Plugin = {
  onValidate({ addValidationRule }) {
    addValidationRule(queryLimitsRule);
  },
};

const yoga = createYoga<ServerContext>({
  schema,
  context: ({ auth, clientIp }) => createContext(auth, clientIp),
  graphqlEndpoint: "/api/graphql",
  fetchAPI: { Response },
  // Only the app itself may read responses with cookies. Yoga's default reflects any
  // Origin with credentials allowed. The native apps load the web from this origin and
  // the CLI is not a browser, so neither needs CORS.
  cors: (request) => ({
    origin: [publicUrl("/", request).origin],
    credentials: true,
    methods: ["GET", "POST", "OPTIONS"],
  }),
  graphiql: !isProduction,
  plugins: [
    // eslint-disable-next-line react-hooks/rules-of-hooks -- Envelop plugin factory, not a React hook
    useDepthLimit({ maxDepth: 10 }),
    queryLimitsPlugin,
    createIdempotencyPlugin(services.idempotency),
  ],
  // Domain and validation errors reach the client with a code, the rest is masked
  maskedErrors: {
    maskError,
    isDev: process.env.NODE_ENV === "development",
  },
  logging: process.env.NODE_ENV === "development" ? "debug" : "info",
});

// The e2e suite drives several browsers as one user, far above what one person does
const GRAPHQL_REQUESTS_PER_MINUTE = process.env.NODE_ENV === "production" ? 100 : 2000;

function resolveAuth(request: Request): Promise<RequestAuth> {
  return resolveRequestAuth(request.headers, {
    resolveApiToken: (rawToken) => services.apiToken.resolveToken(rawToken),
    getSessionUserId: async () => (await auth())?.user?.id ?? null,
  });
}

async function handle(request: NextRequest) {
  // Who is asking is resolved once and reused for the rate limit and the GraphQL context
  const requestAuth = await resolveAuth(request);
  const key = requestAuth.userId ? `user:${requestAuth.userId}` : undefined;
  const limited = rateLimit(request, { maxRequests: GRAPHQL_REQUESTS_PER_MINUTE, key });
  if (limited) return limited;

  return yoga.handleRequest(request, {
    auth: requestAuth,
    clientIp: getClientIp(request.headers),
  });
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  // CSRF hardening — see isJsonContentType
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return NextResponse.json(
      { errors: [{ message: "Content-Type must be application/json" }] },
      { status: 415 },
    );
  }
  return handle(request);
}

/** CORS preflight — answered by Yoga with the allowed origin above, no auth involved. */
export async function OPTIONS(request: NextRequest) {
  return yoga.handleRequest(request, {
    auth: { userId: null, viaApiToken: false, apiTokenId: null },
    clientIp: getClientIp(request.headers),
  });
}
