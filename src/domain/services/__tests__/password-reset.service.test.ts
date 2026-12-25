import { createHash } from "crypto";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  PASSWORD_RESET_TTL_MS,
  PasswordResetService,
  type PasswordResetMail,
  type PasswordResetUserStore,
} from "../password-reset.service";
import type { IPasswordResetTokenRepository } from "../../repositories/password-reset-token.repository";
import type { IMailer, MailMessage } from "../../ports/mailer";
import type { User } from "../../entities/user";
import { checkSessionVersion, sessionVersion } from "@/lib/session-version";

const BASE_URL = "https://sweptmind.test";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Behaves like the table: one row per token hash, validity decided by the caller's clock */
class FakeTokenRepo implements IPasswordResetTokenRepository {
  rows: Array<{ userId: string; tokenHash: string; expiresAt: Date }> = [];

  async replaceForUser(userId: string, tokenHash: string, expiresAt: Date) {
    this.rows = this.rows.filter((row) => row.userId !== userId);
    this.rows.push({ userId, tokenHash, expiresAt });
  }
  async findUserId(tokenHash: string, now: Date) {
    const row = this.rows.find((r) => r.tokenHash === tokenHash && r.expiresAt > now);
    return row?.userId ?? null;
  }
  /** Stores the password of the user whose token was taken; may fail like a database */
  setPassword: (userId: string, hashedPassword: string) => Promise<void> = async () => {};

  /** One transaction: the token goes only if the password was stored */
  async consumeAndSetPassword(tokenHash: string, now: Date, hashedPassword: string) {
    const row = this.rows.find((r) => r.tokenHash === tokenHash && r.expiresAt > now);
    if (!row) return null;
    // Taken at once, so a concurrent request finds nothing (the row lock of DELETE)
    this.rows = this.rows.filter((r) => r !== row);
    try {
      await this.setPassword(row.userId, hashedPassword);
    } catch (err) {
      // Rollback
      this.rows.push(row);
      throw err;
    }
    return row.userId;
  }
  async deleteForUser(userId: string) {
    this.rows = this.rows.filter((row) => row.userId !== userId);
  }
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "user-1",
    name: "Test User",
    email: "test@example.com",
    emailVerified: null,
    image: null,
    hashedPassword: "old-hash",
    createdAt: new Date("2024-01-01"),
    updatedAt: new Date("2024-01-01"),
    onboardingCompleted: true,
    calendarSyncAll: false,
    calendarSyncDateRange: false,
    calendarToken: null,
    calendarTargetListId: null,
    googleCalendarEnabled: false,
    googleCalendarDirection: "both",
    googleCalendarId: "primary",
    googleCalendarSyncToken: null,
    googleCalendarChannelId: null,
    googleCalendarChannelExpiry: null,
    googleCalendarTargetListId: null,
    aiEnabled: true,
    llmModel: null,
    sharingDefaultListId: null,
    ...overrides,
  };
}

describe("PasswordResetService", () => {
  let user: User | undefined;
  let users: PasswordResetUserStore;
  let tokens: FakeTokenRepo;
  let setPassword: ReturnType<
    typeof vi.fn<(userId: string, hashedPassword: string) => Promise<void>>
  >;
  let sent: MailMessage[];
  let composed: PasswordResetMail[];
  let mailer: IMailer;
  let configured: boolean;
  let baseUrl: string | null;
  let now: Date;
  let hashCalls: number;
  let service: PasswordResetService;

  /** Asks for a reset and returns the token from the link in the e-mail */
  async function requestToken(email = "test@example.com"): Promise<string> {
    await service.requestReset(email, "en");
    const mail = composed.at(-1);
    if (mail?.kind !== "reset") throw new Error("no reset e-mail was sent");
    return new URL(mail.resetUrl).searchParams.get("token")!;
  }

  beforeEach(() => {
    user = makeUser();
    users = {
      findByEmail: vi.fn(async () => user),
      getLocale: vi.fn(async () => null),
    };
    setPassword = vi.fn(async (_id: string, hashedPassword: string) => {
      if (user) user = { ...user, hashedPassword };
    });
    tokens = new FakeTokenRepo();
    tokens.setPassword = setPassword;
    sent = [];
    composed = [];
    configured = true;
    baseUrl = BASE_URL;
    now = new Date("2026-12-24T10:00:00Z");
    hashCalls = 0;
    mailer = {
      isConfigured: () => configured,
      send: vi.fn(async (message: MailMessage) => {
        sent.push(message);
      }),
    };
    service = new PasswordResetService({
      users,
      tokens,
      mailer,
      hasher: {
        hash: vi.fn(async (password: string) => `hash(${password})#${++hashCalls}`),
        compare: vi.fn(),
      },
      composeMail: (mail) => {
        composed.push(mail);
        return { subject: `subject:${mail.kind}`, text: `text:${mail.kind}` };
      },
      getBaseUrl: () => baseUrl,
      now: () => now,
    });
  });

  describe("requestReset", () => {
    it("pošle odkaz na adresu účtu a uloží jen hash tokenu", async () => {
      user = makeUser({ email: "Test@Example.com" });

      const token = await requestToken("  test@example.com ");

      expect(users.findByEmail).toHaveBeenCalledWith("test@example.com");
      expect(sent).toEqual([
        { to: "Test@Example.com", subject: "subject:reset", text: "text:reset" },
      ]);
      // 32 random bytes
      expect(Buffer.from(token, "base64url")).toHaveLength(32);
      expect(tokens.rows).toEqual([
        {
          userId: "user-1",
          tokenHash: sha256(token),
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
        },
      ]);
      expect(JSON.stringify(tokens.rows)).not.toContain(token);
    });

    it("odkaz staví z veřejné adresy aplikace a platí 60 minut", async () => {
      const token = await requestToken();

      expect(PASSWORD_RESET_TTL_MS).toBe(60 * 60 * 1000);
      expect(composed).toEqual([
        {
          kind: "reset",
          locale: "en",
          resetUrl: `${BASE_URL}/reset-password?token=${token}`,
          expiresInMinutes: 60,
        },
      ]);
    });

    it("každý token je jiný", async () => {
      const first = await requestToken();
      const second = await requestToken();
      expect(first).not.toBe(second);
    });

    it("píše v jazyce uloženém u účtu, jinak v jazyce požadavku", async () => {
      vi.mocked(users.getLocale).mockResolvedValueOnce("de");
      await service.requestReset("test@example.com", "en");
      vi.mocked(users.getLocale).mockResolvedValueOnce("xx");
      await service.requestReset("test@example.com", "fr");
      await service.requestReset("test@example.com", "it");

      expect(composed.map((mail) => mail.locale)).toEqual(["de", "fr", "it"]);
    });

    it("pro neznámý e-mail skončí stejně – bez e-mailu a bez tokenu", async () => {
      user = undefined;

      await expect(service.requestReset("nobody@example.com", "en")).resolves.toBeUndefined();

      expect(sent).toEqual([]);
      expect(tokens.rows).toEqual([]);
    });

    it("účtu bez hesla (jen Google) pošle upozornění místo odkazu a token nevytvoří", async () => {
      user = makeUser({ hashedPassword: null });

      await expect(service.requestReset("test@example.com", "cs")).resolves.toBeUndefined();

      expect(composed).toEqual([
        { kind: "no-password", locale: "cs", loginUrl: `${BASE_URL}/login` },
      ]);
      expect(sent).toEqual([
        { to: "test@example.com", subject: "subject:no-password", text: "text:no-password" },
      ]);
      expect(tokens.rows).toEqual([]);
    });

    it("bez nastavené pošty nic nedělá a hlásí, že obnovení není k dispozici", async () => {
      configured = false;

      expect(service.isAvailable()).toBe(false);
      await expect(service.requestReset("test@example.com", "en")).resolves.toBeUndefined();

      expect(users.findByEmail).not.toHaveBeenCalled();
      expect(mailer.send).not.toHaveBeenCalled();
      expect(tokens.rows).toEqual([]);
    });

    it("bez veřejné adresy aplikace nic nedělá – odkaz by neměl kam vést", async () => {
      baseUrl = null;

      expect(service.isAvailable()).toBe(false);
      await service.requestReset("test@example.com", "en");

      expect(mailer.send).not.toHaveBeenCalled();
      expect(tokens.rows).toEqual([]);
    });

    it("je k dispozici, když je nastavená pošta i adresa aplikace", () => {
      expect(service.isAvailable()).toBe(true);
    });

    it("když se e-mail nepodaří odeslat, token nezůstane platný", async () => {
      vi.mocked(mailer.send).mockRejectedValueOnce(new Error("smtp down"));

      await expect(service.requestReset("test@example.com", "en")).rejects.toThrow("smtp down");

      expect(tokens.rows).toEqual([]);
    });
  });

  describe("resetPassword", () => {
    it("platným tokenem nastaví nové heslo", async () => {
      const token = await requestToken();

      await expect(service.isTokenValid(token)).resolves.toBe(true);
      await expect(service.resetPassword(token, "new-password")).resolves.toBe(true);

      expect(setPassword).toHaveBeenCalledWith("user-1", "hash(new-password)#1");
    });

    it("token jde použít jen jednou", async () => {
      const token = await requestToken();
      await service.resetPassword(token, "new-password");

      await expect(service.isTokenValid(token)).resolves.toBe(false);
      await expect(service.resetPassword(token, "another-password")).resolves.toBe(false);

      expect(setPassword).toHaveBeenCalledTimes(1);
      expect(tokens.rows).toEqual([]);
    });

    it("ze dvou souběžných požadavků se stejným tokenem uspěje jen jeden", async () => {
      const token = await requestToken();

      const results = await Promise.all([
        service.resetPassword(token, "first-password"),
        service.resetPassword(token, "second-password"),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);
      expect(setPassword).toHaveBeenCalledTimes(1);
    });

    it("když se heslo nepodaří uložit, token zůstane platný a heslo staré", async () => {
      const token = await requestToken();
      setPassword.mockRejectedValueOnce(new Error("connection lost"));

      await expect(service.resetPassword(token, "new-password")).rejects.toThrow("connection lost");

      expect(user!.hashedPassword).toBe("old-hash");
      await expect(service.isTokenValid(token)).resolves.toBe(true);
      // The same link works on the next attempt
      await expect(service.resetPassword(token, "new-password")).resolves.toBe(true);
      expect(user!.hashedPassword).toMatch(/^hash\(new-password\)/);
      expect(tokens.rows).toEqual([]);
    });

    it("token smazaného účtu heslo nikomu nenastaví", async () => {
      const token = await requestToken();
      vi.spyOn(tokens, "consumeAndSetPassword").mockResolvedValueOnce(null);

      await expect(service.resetPassword(token, "new-password")).resolves.toBe(false);
    });

    it("po 60 minutách token přestane platit", async () => {
      const token = await requestToken();

      now = new Date(now.getTime() + 60 * 60 * 1000 - 1);
      await expect(service.isTokenValid(token)).resolves.toBe(true);

      now = new Date(now.getTime() + 1);
      await expect(service.isTokenValid(token)).resolves.toBe(false);
      await expect(service.resetPassword(token, "new-password")).resolves.toBe(false);
      expect(setPassword).not.toHaveBeenCalled();
    });

    it("nový token zneplatní starší token téhož uživatele", async () => {
      const older = await requestToken();
      const newer = await requestToken();

      await expect(service.resetPassword(older, "new-password")).resolves.toBe(false);
      expect(setPassword).not.toHaveBeenCalled();
      await expect(service.resetPassword(newer, "new-password")).resolves.toBe(true);
    });

    it("odmítne cizí, pozměněný i nesmyslný token a heslo kvůli němu nehashuje", async () => {
      const token = await requestToken();
      const flipped = (token[0] === "A" ? "B" : "A") + token.slice(1);
      const findUserId = vi.spyOn(tokens, "findUserId");

      for (const wrong of [flipped, "", "short", `${token}x`, sha256(token), "%".repeat(43)]) {
        await expect(service.isTokenValid(wrong)).resolves.toBe(false);
        await expect(service.resetPassword(wrong, "new-password")).resolves.toBe(false);
      }

      expect(hashCalls).toBe(0);
      expect(setPassword).not.toHaveBeenCalled();
      // Only the well-formed one reaches the database at all
      expect(new Set(findUserId.mock.calls.map(([hash]) => hash))).toEqual(
        new Set([sha256(flipped)]),
      );
      // The real token still works afterwards
      await expect(service.resetPassword(token, "new-password")).resolves.toBe(true);
    });

    it("hash tokenu z databáze jako token nefunguje", async () => {
      await requestToken();
      const stored = tokens.rows[0].tokenHash;

      await expect(service.resetPassword(stored, "new-password")).resolves.toBe(false);
    });

    it("po změně hesla přestanou platit relace vydané se starým heslem", async () => {
      const secret = "test-secret";
      const before = sessionVersion(user!.hashedPassword, secret);
      const token = await requestToken();

      await service.resetPassword(token, "new-password");

      // What the jwt callback in src/lib/auth.ts does with a token issued before the reset
      const after = sessionVersion(user!.hashedPassword, secret);
      expect(checkSessionVersion(before, after, false)).toEqual({ valid: false });
    });
  });
});
