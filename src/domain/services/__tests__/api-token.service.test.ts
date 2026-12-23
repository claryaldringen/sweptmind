import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  ApiTokenLimitError,
  ApiTokenService,
  InvalidApiTokenNameError,
  MAX_API_TOKEN_NAME_LENGTH,
  MAX_API_TOKENS_PER_USER,
} from "../api-token.service";
import type { ApiToken } from "../../entities/api-token";

function makeToken(overrides: Partial<ApiToken> = {}): ApiToken {
  return {
    id: "tok-1",
    userId: "user-1",
    tokenHash: "hashed",
    name: "Test",
    lastUsedAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}
import type { IApiTokenRepository } from "../../repositories/api-token.repository";

function createMockRepo(): IApiTokenRepository {
  return {
    create: vi.fn(),
    findByTokenHash: vi.fn(),
    findByUserId: vi.fn(),
    updateLastUsed: vi.fn(),
    delete: vi.fn(),
  };
}

describe("ApiTokenService", () => {
  let repo: IApiTokenRepository;
  let service: ApiTokenService;

  beforeEach(() => {
    repo = createMockRepo();
    vi.mocked(repo.findByUserId).mockResolvedValue([]);
    service = new ApiTokenService(repo);
  });

  describe("createToken", () => {
    it("should return a token string starting with sm_", async () => {
      vi.mocked(repo.create).mockResolvedValue({
        id: "tok-1",
        userId: "user-1",
        tokenHash: "hashed",
        name: "My Token",
        lastUsedAt: null,
        createdAt: new Date(),
      });

      const result = await service.createToken("user-1", "My Token");
      expect(result.rawToken).toMatch(/^sm_[a-f0-9]{64}$/);
      expect(result.token.name).toBe("My Token");
      expect(repo.create).toHaveBeenCalledWith({
        userId: "user-1",
        tokenHash: expect.any(String),
        name: "My Token",
      });
    });
  });

  describe("createToken limits", () => {
    it("refuses a token over the per-user cap", async () => {
      vi.mocked(repo.findByUserId).mockResolvedValue(
        Array.from({ length: MAX_API_TOKENS_PER_USER }, (_, i) => makeToken({ id: `tok-${i}` })),
      );

      await expect(service.createToken("user-1", "One more")).rejects.toBeInstanceOf(
        ApiTokenLimitError,
      );
      expect(repo.create).not.toHaveBeenCalled();
    });

    it("allows the last token under the cap", async () => {
      vi.mocked(repo.findByUserId).mockResolvedValue(
        Array.from({ length: MAX_API_TOKENS_PER_USER - 1 }, (_, i) =>
          makeToken({ id: `tok-${i}` }),
        ),
      );
      vi.mocked(repo.create).mockResolvedValue(makeToken());

      await expect(service.createToken("user-1", "Last")).resolves.toBeDefined();
    });

    it("refuses an empty or too long name and trims the rest", async () => {
      await expect(service.createToken("user-1", "   ")).rejects.toBeInstanceOf(
        InvalidApiTokenNameError,
      );
      await expect(
        service.createToken("user-1", "x".repeat(MAX_API_TOKEN_NAME_LENGTH + 1)),
      ).rejects.toBeInstanceOf(InvalidApiTokenNameError);
      expect(repo.create).not.toHaveBeenCalled();

      vi.mocked(repo.create).mockResolvedValue(makeToken({ name: "Laptop" }));
      await service.createToken("user-1", "  Laptop  ");
      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ name: "Laptop" }));
    });
  });

  describe("resolveToken", () => {
    const now = new Date("2026-01-01T12:00:00Z");

    it("returns the owner and the token id", async () => {
      vi.mocked(repo.findByTokenHash).mockResolvedValue(makeToken({ id: "tok-9" }));
      await expect(service.resolveToken("sm_x", now)).resolves.toEqual({
        userId: "user-1",
        tokenId: "tok-9",
      });
    });

    it("does not write lastUsedAt again within five minutes", async () => {
      vi.mocked(repo.findByTokenHash).mockResolvedValue(
        makeToken({ lastUsedAt: new Date(now.getTime() - 4 * 60 * 1000) }),
      );
      await service.resolveToken("sm_x", now);
      expect(repo.updateLastUsed).not.toHaveBeenCalled();
    });

    it("writes lastUsedAt when the stored value is older than five minutes", async () => {
      vi.mocked(repo.findByTokenHash).mockResolvedValue(
        makeToken({ lastUsedAt: new Date(now.getTime() - 5 * 60 * 1000 - 1) }),
      );
      await service.resolveToken("sm_x", now);
      expect(repo.updateLastUsed).toHaveBeenCalledWith("tok-1");
    });

    it("returns null for an unknown token without writing", async () => {
      vi.mocked(repo.findByTokenHash).mockResolvedValue(undefined);
      await expect(service.resolveToken("sm_nope", now)).resolves.toBeNull();
      expect(repo.updateLastUsed).not.toHaveBeenCalled();
    });
  });

  describe("validateToken", () => {
    it("should return userId for valid token", async () => {
      vi.mocked(repo.create).mockResolvedValue({
        id: "tok-1",
        userId: "user-1",
        tokenHash: "hashed",
        name: "Test",
        lastUsedAt: null,
        createdAt: new Date(),
      });

      const { rawToken } = await service.createToken("user-1", "Test");

      const hash = await service.hashToken(rawToken);
      vi.mocked(repo.findByTokenHash).mockResolvedValue({
        id: "tok-1",
        userId: "user-1",
        tokenHash: hash,
        name: "Test",
        lastUsedAt: null,
        createdAt: new Date(),
      });

      const userId = await service.validateToken(rawToken);
      expect(userId).toBe("user-1");
      expect(repo.updateLastUsed).toHaveBeenCalledWith("tok-1");
    });

    it("should return null for invalid token", async () => {
      vi.mocked(repo.findByTokenHash).mockResolvedValue(undefined);
      const userId = await service.validateToken("sm_invalid");
      expect(userId).toBeNull();
    });
  });

  describe("listTokens", () => {
    it("should return tokens for user", async () => {
      const tokens = [
        {
          id: "tok-1",
          userId: "user-1",
          tokenHash: "h1",
          name: "Token 1",
          lastUsedAt: null,
          createdAt: new Date(),
        },
      ];
      vi.mocked(repo.findByUserId).mockResolvedValue(tokens);

      const result = await service.listTokens("user-1");
      expect(result).toEqual(tokens);
    });
  });

  describe("revokeToken", () => {
    it("should delete only the user's own token", async () => {
      await service.revokeToken("tok-1", "user-1");
      expect(repo.delete).toHaveBeenCalledWith("tok-1", "user-1");
    });
  });
});
