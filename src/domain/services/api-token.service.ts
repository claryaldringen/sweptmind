import { createHash, randomBytes } from "crypto";
import type { IApiTokenRepository } from "../repositories/api-token.repository";
import {
  MAX_API_TOKEN_NAME_LENGTH,
  MAX_API_TOKENS_PER_USER,
  type ApiToken,
} from "../entities/api-token";

export { MAX_API_TOKEN_NAME_LENGTH, MAX_API_TOKENS_PER_USER };
/** `lastUsedAt` is informative — one write per token per this interval is enough */
export const LAST_USED_WRITE_INTERVAL_MS = 5 * 60 * 1000;

export class ApiTokenLimitError extends Error {
  constructor() {
    super(`You can have at most ${MAX_API_TOKENS_PER_USER} API tokens`);
    this.name = "ApiTokenLimitError";
  }
}

export class InvalidApiTokenNameError extends Error {
  constructor() {
    super(`Token name must have 1 to ${MAX_API_TOKEN_NAME_LENGTH} characters`);
    this.name = "InvalidApiTokenNameError";
  }
}

export class ApiTokenService {
  constructor(private readonly repo: IApiTokenRepository) {}

  async createToken(userId: string, name: string): Promise<{ rawToken: string; token: ApiToken }> {
    const trimmedName = name.trim();
    if (trimmedName.length === 0 || trimmedName.length > MAX_API_TOKEN_NAME_LENGTH) {
      throw new InvalidApiTokenNameError();
    }
    const existing = await this.repo.findByUserId(userId);
    if (existing.length >= MAX_API_TOKENS_PER_USER) {
      throw new ApiTokenLimitError();
    }

    const rawToken = `sm_${randomBytes(32).toString("hex")}`;
    const tokenHash = await this.hashToken(rawToken);
    const token = await this.repo.create({ userId, tokenHash, name: trimmedName });
    return { rawToken, token };
  }

  /** The token's owner and id, or null for an unknown token. */
  async resolveToken(
    rawToken: string,
    now: Date = new Date(),
  ): Promise<{ userId: string; tokenId: string } | null> {
    const tokenHash = await this.hashToken(rawToken);
    const token = await this.repo.findByTokenHash(tokenHash);
    if (!token) return null;
    if (
      !token.lastUsedAt ||
      now.getTime() - token.lastUsedAt.getTime() > LAST_USED_WRITE_INTERVAL_MS
    ) {
      await this.repo.updateLastUsed(token.id);
    }
    return { userId: token.userId, tokenId: token.id };
  }

  async validateToken(rawToken: string): Promise<string | null> {
    return (await this.resolveToken(rawToken))?.userId ?? null;
  }

  async hashToken(rawToken: string): Promise<string> {
    return createHash("sha256").update(rawToken).digest("hex");
  }

  async listTokens(userId: string): Promise<ApiToken[]> {
    return this.repo.findByUserId(userId);
  }

  async revokeToken(id: string, userId: string): Promise<void> {
    await this.repo.delete(id, userId);
  }
}
