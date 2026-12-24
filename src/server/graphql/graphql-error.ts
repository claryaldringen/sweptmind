import { GraphQLError, type GraphQLErrorOptions } from "graphql";

/** graphql-yoga 6 no longer exports this helper. */
export function createGraphQLError(message: string, options?: GraphQLErrorOptions): GraphQLError {
  return new GraphQLError(message, options);
}
