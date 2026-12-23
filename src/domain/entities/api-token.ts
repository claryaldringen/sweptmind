export const MAX_API_TOKENS_PER_USER = 20;
export const MAX_API_TOKEN_NAME_LENGTH = 64;

export interface ApiToken {
  id: string;
  userId: string;
  tokenHash: string;
  name: string;
  lastUsedAt: Date | null;
  createdAt: Date;
}

export interface CreateApiTokenInput {
  userId: string;
  tokenHash: string;
  name: string;
}
