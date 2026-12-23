import { describe, it, expect, vi, beforeEach } from "vitest";
import { UserService } from "../user.service";
import type { IUserRepository } from "../../repositories/user.repository";
import type { IListRepository } from "../../repositories/list.repository";
import type { User } from "../../entities/user";

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "user-1",
    name: "Test User",
    email: "test@example.com",
    emailVerified: null,
    image: null,
    hashedPassword: "hashed_password",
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

function makeUserRepo(overrides: Partial<IUserRepository> = {}): IUserRepository {
  return {
    findById: vi.fn(),
    findByEmail: vi.fn(),
    delete: vi.fn(),
    create: vi.fn(),
    findByCalendarToken: vi.fn(),
    getCalendarToken: vi.fn(),
    regenerateCalendarToken: vi.fn(),
    updateCalendarSyncAll: vi.fn(),
    getCalendarSyncAll: vi.fn(),
    updateCalendarSyncDateRange: vi.fn(),
    getCalendarSyncDateRange: vi.fn(),
    updateCalendarTargetListId: vi.fn(),
    getCalendarTargetListId: vi.fn(),
    updateOnboardingCompleted: vi.fn(),
    updatePassword: vi.fn(),
    createPasswordResetToken: vi.fn(),
    validatePasswordResetToken: vi.fn(),
    deletePasswordResetToken: vi.fn(),
    updateAiEnabled: vi.fn(),
    updateClientSettings: vi.fn(),
    updateLlmModel: vi.fn(),
    updateGoogleCalendarEnabled: vi.fn(),
    getGoogleCalendarEnabled: vi.fn(),
    updateGoogleCalendarDirection: vi.fn(),
    getGoogleCalendarDirection: vi.fn(),
    updateGoogleCalendarSyncToken: vi.fn(),
    updateGoogleCalendarChannel: vi.fn(),
    updateGoogleCalendarTargetListId: vi.fn(),
    getGoogleCalendarTargetListId: vi.fn(),
    getGoogleCalendarSettings: vi.fn(),
    findUsersWithGoogleCalendarEnabled: vi.fn(),
    findUsersWithExpiringChannels: vi.fn(),
    updateSharingDefaultList: vi.fn(),
    getTimeZone: vi.fn().mockResolvedValue(null),
    ...overrides,
  };
}

describe("UserService", () => {
  let userRepo: IUserRepository;
  let listRepo: { findById: ReturnType<typeof vi.fn> };
  let service: UserService;

  beforeEach(() => {
    userRepo = makeUserRepo();
    // Výchozí stav: seznam patří uživateli
    listRepo = { findById: vi.fn().mockResolvedValue({ id: "list-1", userId: "user-1" }) };
    service = new UserService(userRepo, listRepo as unknown as IListRepository);
  });

  describe("cílové seznamy (kalendář, Google kalendář, sdílení)", () => {
    const setters = [
      ["updateCalendarTargetListId", "updateCalendarTargetListId"],
      ["updateGoogleCalendarTargetListId", "updateGoogleCalendarTargetListId"],
      ["updateSharingDefaultList", "updateSharingDefaultList"],
    ] as const;

    it.each(setters)("%s uloží vlastní seznam", async (method, repoMethod) => {
      await service[method]("user-1", "list-1");

      expect(listRepo.findById).toHaveBeenCalledWith("list-1", "user-1");
      expect(userRepo[repoMethod]).toHaveBeenCalledWith("user-1", "list-1");
    });

    it.each(setters)("%s odmítne cizí seznam", async (method, repoMethod) => {
      listRepo.findById.mockResolvedValue(undefined);

      await expect(service[method]("user-1", "foreign-list")).rejects.toThrow("List not found");
      expect(userRepo[repoMethod]).not.toHaveBeenCalled();
    });

    it.each(setters)("%s s null nastavení zruší bez ověřování", async (method, repoMethod) => {
      await service[method]("user-1", null);

      expect(listRepo.findById).not.toHaveBeenCalled();
      expect(userRepo[repoMethod]).toHaveBeenCalledWith("user-1", null);
    });
  });

  describe("getById", () => {
    it("deleguje na repo", async () => {
      const user = makeUser();
      vi.mocked(userRepo.findById).mockResolvedValue(user);

      const result = await service.getById("user-1");

      expect(result).toEqual(user);
      expect(userRepo.findById).toHaveBeenCalledWith("user-1");
    });
  });

  describe("getCalendarToken", () => {
    it("deleguje na repo", async () => {
      vi.mocked(userRepo.getCalendarToken).mockResolvedValue("token-123");

      const result = await service.getCalendarToken("user-1");

      expect(result).toBe("token-123");
      expect(userRepo.getCalendarToken).toHaveBeenCalledWith("user-1");
    });
  });

  describe("updateOnboardingCompleted", () => {
    it("deleguje na repo", async () => {
      await service.updateOnboardingCompleted("user-1", true);

      expect(userRepo.updateOnboardingCompleted).toHaveBeenCalledWith("user-1", true);
    });
  });

  describe("updateClientSettings", () => {
    it("uloží platné časové pásmo a jazyk", async () => {
      await service.updateClientSettings("user-1", { timezone: "Europe/Prague", locale: "en" });
      expect(userRepo.updateClientSettings).toHaveBeenCalledWith("user-1", {
        timezone: "Europe/Prague",
        locale: "en",
      });
    });

    it("neplatné hodnoty ignoruje", async () => {
      await service.updateClientSettings("user-1", { timezone: "Mars/Olympus", locale: "en" });
      expect(userRepo.updateClientSettings).toHaveBeenCalledWith("user-1", { locale: "en" });
    });

    it("bez platných hodnot nic nezapisuje", async () => {
      await service.updateClientSettings("user-1", { timezone: "nonsense", locale: "pl" });
      expect(userRepo.updateClientSettings).not.toHaveBeenCalled();
    });

    it("přijme všechny jazyky aplikace", async () => {
      await service.updateClientSettings("user-1", { locale: "de" });
      expect(userRepo.updateClientSettings).toHaveBeenCalledWith("user-1", { locale: "de" });
    });
  });

  describe("regenerateCalendarToken", () => {
    it("deleguje na repo", async () => {
      vi.mocked(userRepo.regenerateCalendarToken).mockResolvedValue("new-token");
      const result = await service.regenerateCalendarToken("user-1");
      expect(result).toBe("new-token");
      expect(userRepo.regenerateCalendarToken).toHaveBeenCalledWith("user-1");
    });
  });

  describe("updateCalendarSyncAll", () => {
    it("deleguje na repo", async () => {
      await service.updateCalendarSyncAll("user-1", true);
      expect(userRepo.updateCalendarSyncAll).toHaveBeenCalledWith("user-1", true);
    });
  });

  describe("getCalendarSyncAll", () => {
    it("deleguje na repo", async () => {
      vi.mocked(userRepo.getCalendarSyncAll).mockResolvedValue(true);
      const result = await service.getCalendarSyncAll("user-1");
      expect(result).toBe(true);
      expect(userRepo.getCalendarSyncAll).toHaveBeenCalledWith("user-1");
    });
  });

  describe("updateGoogleCalendarEnabled", () => {
    it("deleguje na repo", async () => {
      await service.updateGoogleCalendarEnabled("user-1", true);
      expect(userRepo.updateGoogleCalendarEnabled).toHaveBeenCalledWith("user-1", true);
    });
  });

  describe("getGoogleCalendarEnabled", () => {
    it("deleguje na repo", async () => {
      vi.mocked(userRepo.getGoogleCalendarEnabled).mockResolvedValue(true);
      const result = await service.getGoogleCalendarEnabled("user-1");
      expect(result).toBe(true);
      expect(userRepo.getGoogleCalendarEnabled).toHaveBeenCalledWith("user-1");
    });
  });

  describe("updateGoogleCalendarDirection", () => {
    it("deleguje na repo", async () => {
      await service.updateGoogleCalendarDirection("user-1", "push");
      expect(userRepo.updateGoogleCalendarDirection).toHaveBeenCalledWith("user-1", "push");
    });
  });

  describe("getGoogleCalendarDirection", () => {
    it("deleguje na repo", async () => {
      vi.mocked(userRepo.getGoogleCalendarDirection).mockResolvedValue("pull");
      const result = await service.getGoogleCalendarDirection("user-1");
      expect(result).toBe("pull");
      expect(userRepo.getGoogleCalendarDirection).toHaveBeenCalledWith("user-1");
    });
  });

  describe("getGoogleCalendarSettings", () => {
    it("deleguje na repo", async () => {
      const settings = {
        enabled: true,
        direction: "both",
        calendarId: "primary",
        syncToken: "token-123",
        channelId: "channel-1",
        channelExpiry: new Date("2026-04-01"),
        targetListId: null,
        syncAll: false,
        syncDateRange: false,
      };
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue(settings);
      const result = await service.getGoogleCalendarSettings("user-1");
      expect(result).toEqual(settings);
      expect(userRepo.getGoogleCalendarSettings).toHaveBeenCalledWith("user-1");
    });
  });
});
