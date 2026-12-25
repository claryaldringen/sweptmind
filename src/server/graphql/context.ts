import { services, repos, type Services } from "@/infrastructure/container";
import { createDataLoaders, type DataLoaders } from "./dataloaders";
import type { RequestAuth } from "./request-auth";

export interface GraphQLContext {
  services: Services;
  loaders: DataLoaders;
  userId: string | null;
  /** Authenticated with an API token (CLI, MCP) rather than the browser session */
  viaApiToken: boolean;
  /** Id of the API token the request came with, null for session requests */
  apiTokenId: string | null;
  /** Client address as reported by the reverse proxy — for per-IP rate limits */
  clientIp: string;
}

/** The route resolves who is asking once per request and passes it in. */
export function createContext(auth: RequestAuth, clientIp: string): GraphQLContext {
  return {
    services,
    loaders: createDataLoaders(repos, auth.userId ?? ""),
    userId: auth.userId,
    viaApiToken: auth.viaApiToken,
    apiTokenId: auth.apiTokenId,
    clientIp,
  };
}
