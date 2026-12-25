import { describe, it, expect, vi, beforeEach } from "vitest";
import { OnboardingService } from "../onboarding.service";
import type { IListRepository } from "../../repositories/list.repository";
import type { ILocationRepository } from "../../repositories/location.repository";
import type { IUserRepository } from "../../repositories/user.repository";

describe("OnboardingService", () => {
  let listRepo: {
    findDefault: ReturnType<typeof vi.fn>;
    findMaxSortOrder: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let locationRepo: { create: ReturnType<typeof vi.fn> };
  let userRepo: { updateOnboardingCompleted: ReturnType<typeof vi.fn> };
  let service: OnboardingService;

  beforeEach(() => {
    listRepo = {
      findDefault: vi.fn().mockResolvedValue(undefined),
      findMaxSortOrder: vi.fn().mockResolvedValue(undefined),
      create: vi.fn().mockResolvedValue({ id: "list-1" }),
      update: vi.fn(),
    };
    locationRepo = { create: vi.fn().mockResolvedValue({ id: "loc-1" }) };
    userRepo = { updateOnboardingCompleted: vi.fn() };
    service = new OnboardingService(
      listRepo as unknown as IListRepository,
      locationRepo as unknown as ILocationRepository,
      userRepo as unknown as IUserRepository,
    );
  });

  describe("setUpNewUser", () => {
    it("založí výchozí seznam a označí onboarding za nedokončený", async () => {
      await service.setUpNewUser("user-1");

      expect(listRepo.create).toHaveBeenCalledWith({
        userId: "user-1",
        name: "Tasks",
        isDefault: true,
        sortOrder: 0,
      });
      expect(userRepo.updateOnboardingCompleted).toHaveBeenCalledWith("user-1", false);
    });

    it("druhé volání nezaloží druhý výchozí seznam", async () => {
      listRepo.findDefault.mockResolvedValue({ id: "list-default", isDefault: true });

      await service.setUpNewUser("user-1");

      expect(listRepo.findDefault).toHaveBeenCalledWith("user-1");
      expect(listRepo.create).not.toHaveBeenCalled();
      expect(userRepo.updateOnboardingCompleted).toHaveBeenCalledWith("user-1", false);
    });
  });

  describe("complete", () => {
    it("založí seznamy (s lokací a kontextem) a dokončí onboarding", async () => {
      await service.complete("user-1", [
        { name: "Práce", icon: "briefcase", deviceContext: "computer", location: null },
        {
          name: "Doma",
          icon: null,
          deviceContext: null,
          location: { name: "Domov", latitude: 50, longitude: 14, address: null },
        },
      ]);

      expect(listRepo.create).toHaveBeenCalledTimes(2);
      expect(locationRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: "user-1", name: "Domov" }),
      );
      expect(listRepo.update).toHaveBeenCalledWith("list-1", "user-1", {
        deviceContext: null,
        locationId: "loc-1",
      });
      expect(userRepo.updateOnboardingCompleted).toHaveBeenCalledWith("user-1", true);
    });
  });
});
