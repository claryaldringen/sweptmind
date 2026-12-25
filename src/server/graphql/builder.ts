import { GraphQLError } from "graphql";
import SchemaBuilder from "@pothos/core";
import ScopeAuthPlugin from "@pothos/plugin-scope-auth";
import type { GraphQLContext } from "./context";

export const builder = new SchemaBuilder<{
  Context: GraphQLContext;
  AuthScopes: {
    authenticated: boolean;
    /**
     * Signed in through the browser session, not an API token. For anything that manages
     * credentials or money — a leaked CLI/MCP token must not be able to do it.
     */
    session: boolean;
  };
}>({
  plugins: [ScopeAuthPlugin],
  scopeAuth: {
    // Same message as the plugin's default, plus a code clients can tell apart:
    // not signed in at all vs. signed in but not allowed (e.g. an API token on a
    // session-only field)
    unauthorizedError: (_parent, context, _info, result) =>
      new GraphQLError(result.message, {
        extensions: { code: context.userId ? "FORBIDDEN" : "UNAUTHENTICATED" },
      }),
    authScopes: async (context) => ({
      authenticated: !!context.userId,
      session: !!context.userId && !context.viaApiToken,
    }),
  },
});

builder.queryType({});
builder.mutationType({});
