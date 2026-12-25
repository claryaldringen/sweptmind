import { GraphQLError } from "graphql";
import { builder } from "../builder";
import { ApiTokenLimitError, InvalidApiTokenNameError } from "@/domain/services/api-token.service";
import { ApiTokenRef } from "./refs";

export const ApiTokenType = ApiTokenRef.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    name: t.exposeString("name"),
    lastUsedAt: t.string({
      nullable: true,
      resolve: (token) => token.lastUsedAt?.toISOString() ?? null,
    }),
    createdAt: t.string({
      resolve: (token) => token.createdAt.toISOString(),
    }),
  }),
});

// Query: list user's API tokens
builder.queryField("apiTokens", (t) =>
  t.field({
    type: [ApiTokenType],
    authScopes: { authenticated: true },
    resolve: async (_root, _args, ctx) => {
      return ctx.services.apiToken.listTokens(ctx.userId!);
    },
  }),
);

// Mutation: create API token (returns raw token — shown only once).
// Managing tokens needs the browser session: a leaked token must not mint or revoke others.
const CreateApiTokenPayload = builder.objectRef<{
  rawToken: string;
  id: string;
  name: string;
}>("CreateApiTokenPayload");
CreateApiTokenPayload.implement({
  fields: (t) => ({
    rawToken: t.exposeString("rawToken"),
    id: t.exposeString("id"),
    name: t.exposeString("name"),
  }),
});

builder.mutationField("createApiToken", (t) =>
  t.field({
    type: CreateApiTokenPayload,
    authScopes: { session: true },
    args: {
      name: t.arg.string({ required: true }),
    },
    resolve: async (_root, { name }, ctx) => {
      try {
        const { rawToken, token } = await ctx.services.apiToken.createToken(ctx.userId!, name);
        return { rawToken, id: token.id, name: token.name };
      } catch (err) {
        // Unlike plain errors, a GraphQLError reaches the client unmasked
        if (err instanceof ApiTokenLimitError) {
          throw new GraphQLError(err.message, { extensions: { code: "API_TOKEN_LIMIT" } });
        }
        if (err instanceof InvalidApiTokenNameError) {
          throw new GraphQLError(err.message, { extensions: { code: "INVALID_TOKEN_NAME" } });
        }
        throw err;
      }
    },
  }),
);

// Mutation: revoke API token
builder.mutationField("revokeApiToken", (t) =>
  t.field({
    type: "Boolean",
    authScopes: { session: true },
    args: {
      id: t.arg.string({ required: true }),
    },
    resolve: async (_root, { id }, ctx) => {
      await ctx.services.apiToken.revokeToken(id, ctx.userId!);
      return true;
    },
  }),
);

// Mutation: the API token used for this request revokes itself (`sm logout`)
builder.mutationField("revokeCurrentApiToken", (t) =>
  t.field({
    type: "Boolean",
    authScopes: { authenticated: true },
    resolve: async (_root, _args, ctx) => {
      if (!ctx.apiTokenId) return false;
      await ctx.services.apiToken.revokeToken(ctx.apiTokenId, ctx.userId!);
      return true;
    },
  }),
);
