import { describe, it, expect, vi, beforeEach } from "vitest";
import { ConnectionService } from "../connection.service";
import type { IConnectionInviteRepository } from "../../repositories/connection-invite.repository";
import type { IUserConnectionRepository } from "../../repositories/user-connection.repository";
import type { IListRepository } from "../../repositories/list.repository";
import type { IUserRepository } from "../../repositories/user.repository";
import type { List } from "../../entities/list";
import type { INotificationSender } from "../../ports/notification-sender";
import type { ConnectionInvite } from "../../entities/connection-invite";
import type { UserConnection } from "../../entities/user-connection";

function makeInvite(overrides: Partial<ConnectionInvite> = {}): ConnectionInvite {
  return {
    id: "invite-1",
    fromUserId: "user-1",
    taskId: null,
    token: "token-abc",
    status: "pending",
    acceptedByUserId: null,
    expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24),
    createdAt: new Date("2024-01-01"),
    ...overrides,
  };
}

function makeConnection(overrides: Partial<UserConnection> = {}): UserConnection {
  return {
    id: "conn-1",
    userId: "user-1",
    connectedUserId: "user-2",
    targetListId: null,
    status: "active",
    createdAt: new Date("2024-01-01"),
    ...overrides,
  };
}

function makeInviteRepo(
  overrides: Partial<IConnectionInviteRepository> = {},
): IConnectionInviteRepository {
  return {
    create: vi.fn().mockResolvedValue(makeInvite()),
    findByToken: vi.fn().mockResolvedValue(undefined),
    accept: vi.fn().mockResolvedValue(makeInvite({ status: "accepted" })),
    release: vi.fn().mockResolvedValue(undefined),
    findByUser: vi.fn().mockResolvedValue([]),
    delete: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeConnectionRepo(
  overrides: Partial<IUserConnectionRepository> = {},
): IUserConnectionRepository {
  return {
    create: vi.fn().mockResolvedValue(makeConnection()),
    findByUser: vi.fn().mockResolvedValue([]),
    findBetween: vi.fn().mockResolvedValue(undefined),
    findById: vi.fn().mockResolvedValue(undefined),
    updateTargetList: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    countSharedTasks: vi.fn().mockResolvedValue(0),
    ...overrides,
  };
}

function makeListRepo(overrides: Partial<IListRepository> = {}): IListRepository {
  return {
    findDefault: vi.fn().mockResolvedValue(undefined),
    findById: vi.fn().mockResolvedValue(undefined),
    findByIds: vi.fn().mockResolvedValue([]),
    findByUser: vi.fn().mockResolvedValue([]),
    findByGroup: vi.fn().mockResolvedValue([]),
    findMaxSortOrder: vi.fn().mockResolvedValue(undefined),
    create: vi.fn(),
    update: vi.fn(),
    deleteNonDefault: vi.fn(),
    reorder: vi.fn(),
    ungroupByGroupId: vi.fn(),
    deleteManyNonDefault: vi.fn(),
    ...overrides,
  };
}

function makeNotificationSender(overrides: Partial<INotificationSender> = {}): INotificationSender {
  return {
    send: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("ConnectionService", () => {
  let inviteRepo: IConnectionInviteRepository;
  let connectionRepo: IUserConnectionRepository;
  let listRepo: IListRepository;
  let userRepo: { findById: ReturnType<typeof vi.fn> };
  let notificationSender: INotificationSender;
  let service: ConnectionService;

  beforeEach(() => {
    inviteRepo = makeInviteRepo();
    connectionRepo = makeConnectionRepo();
    listRepo = makeListRepo();
    notificationSender = makeNotificationSender();
    userRepo = { findById: vi.fn().mockResolvedValue(undefined) };
    service = new ConnectionService(
      inviteRepo,
      connectionRepo,
      listRepo,
      userRepo as unknown as IUserRepository,
      notificationSender,
    );
  });

  describe("createInvite", () => {
    it("creates an invite and calls inviteRepo.create", async () => {
      const invite = makeInvite();
      vi.mocked(inviteRepo.create).mockResolvedValue(invite);

      const result = await service.createInvite("user-1");

      expect(inviteRepo.create).toHaveBeenCalledWith("user-1", undefined);
      expect(result).toEqual(invite);
    });
  });

  describe("acceptInvite", () => {
    it("valid invite — calls accept, creates connection, sends notification, returns UserConnection", async () => {
      const invite = makeInvite({ fromUserId: "user-1" });
      const connection = makeConnection({ userId: "user-1", connectedUserId: "user-2" });
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(invite);
      vi.mocked(connectionRepo.create).mockResolvedValue(connection);

      const result = await service.acceptInvite("token-abc", "user-2");

      expect(inviteRepo.accept).toHaveBeenCalledWith("token-abc", "user-2");
      expect(connectionRepo.create).toHaveBeenCalledWith("user-1", "user-2");
      expect(notificationSender.send).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({ type: "invite_accepted" }),
      );
      expect(result).toEqual(connection);
    });

    it("already accepted invite — throws 'Invite already used'", async () => {
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(makeInvite({ status: "accepted" }));

      await expect(service.acceptInvite("token-abc", "user-2")).rejects.toThrow(
        "Invite already used",
      );
    });

    it("self-invite — throws 'Cannot connect with yourself'", async () => {
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(makeInvite({ fromUserId: "user-1" }));

      await expect(service.acceptInvite("token-abc", "user-1")).rejects.toThrow(
        "Cannot connect with yourself",
      );
    });

    it("expired invite — throws 'Invite expired'", async () => {
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(
        makeInvite({ expiresAt: new Date(Date.now() - 1000) }),
      );

      await expect(service.acceptInvite("token-abc", "user-2")).rejects.toThrow("Invite expired");
    });

    it("already connected — throws 'Already connected'", async () => {
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(makeInvite({ fromUserId: "user-1" }));
      vi.mocked(connectionRepo.findBetween).mockResolvedValue(makeConnection());

      await expect(service.acceptInvite("token-abc", "user-2")).rejects.toThrow(
        "Already connected",
      );
    });

    it("souběh – pozvánku mezitím přijal někdo jiný: žádné propojení ani notifikace", async () => {
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(makeInvite({ fromUserId: "user-1" }));
      vi.mocked(inviteRepo.accept).mockResolvedValue(undefined);

      await expect(service.acceptInvite("token-abc", "user-2")).rejects.toThrow(
        "Invite already used",
      );
      expect(connectionRepo.create).not.toHaveBeenCalled();
      expect(notificationSender.send).not.toHaveBeenCalled();
    });

    it("když se propojení nepodaří vytvořit, pozvánka se vrátí mezi čekající", async () => {
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(makeInvite({ fromUserId: "user-1" }));
      vi.mocked(connectionRepo.create).mockRejectedValue(new Error("unique violation"));

      await expect(service.acceptInvite("token-abc", "user-2")).rejects.toThrow("unique violation");
      expect(inviteRepo.release).toHaveBeenCalledWith("token-abc");
      expect(notificationSender.send).not.toHaveBeenCalled();
    });

    it("notifikace nese jméno toho, kdo pozvánku přijal (text skládá odesílatel)", async () => {
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(makeInvite({ fromUserId: "user-1" }));
      userRepo.findById.mockResolvedValue({ id: "user-2", name: "Jana", email: "j@example.com" });

      await service.acceptInvite("token-abc", "user-2");

      expect(notificationSender.send).toHaveBeenCalledWith("user-1", {
        type: "invite_accepted",
        userName: "Jana",
      });
    });

    it("invalid token — throws 'Invite not found'", async () => {
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(undefined);

      await expect(service.acceptInvite("bad-token", "user-2")).rejects.toThrow("Invite not found");
    });
  });

  describe("disconnect", () => {
    it("calls connectionRepo.delete", async () => {
      await service.disconnect("user-1", "user-2");

      expect(connectionRepo.delete).toHaveBeenCalledWith("user-1", "user-2");
    });
  });

  describe("getInvitePreview", () => {
    it("neexistující, použitá nebo propadlá pozvánka je neplatná", async () => {
      expect(await service.getInvitePreview("nope", null)).toEqual({ status: "invalid" });

      vi.mocked(inviteRepo.findByToken).mockResolvedValue(makeInvite({ status: "accepted" }));
      expect(await service.getInvitePreview("token-abc", null)).toEqual({ status: "invalid" });

      vi.mocked(inviteRepo.findByToken).mockResolvedValue(
        makeInvite({ expiresAt: new Date(Date.now() - 1000) }),
      );
      expect(await service.getInvitePreview("token-abc", "user-2")).toEqual({ status: "invalid" });
    });

    it("nepřihlášený vidí jméno zvoucího a musí se přihlásit", async () => {
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(makeInvite({ fromUserId: "user-1" }));
      userRepo.findById.mockResolvedValue({ id: "user-1", name: "Martin", email: "m@example.com" });

      expect(await service.getInvitePreview("token-abc", null)).toEqual({
        status: "valid",
        inviterName: "Martin",
        viewer: "anonymous",
      });
      expect(connectionRepo.findBetween).not.toHaveBeenCalled();
    });

    it("bez jména použije e-mail, bez obojího null (stránka doplní „Někdo“)", async () => {
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(makeInvite({ fromUserId: "user-1" }));
      userRepo.findById.mockResolvedValue({ id: "user-1", name: null, email: "m@example.com" });
      expect(await service.getInvitePreview("token-abc", null)).toMatchObject({
        inviterName: "m@example.com",
      });

      userRepo.findById.mockResolvedValue(undefined);
      expect(await service.getInvitePreview("token-abc", null)).toMatchObject({
        inviterName: null,
      });
    });

    it("rozliší vlastní pozvánku, existující propojení a možnost přijmout", async () => {
      vi.mocked(inviteRepo.findByToken).mockResolvedValue(makeInvite({ fromUserId: "user-1" }));

      expect(await service.getInvitePreview("token-abc", "user-1")).toMatchObject({
        viewer: "own",
      });

      expect(await service.getInvitePreview("token-abc", "user-2")).toMatchObject({
        viewer: "can_accept",
      });

      vi.mocked(connectionRepo.findBetween).mockResolvedValue(makeConnection());
      expect(await service.getInvitePreview("token-abc", "user-2")).toMatchObject({
        viewer: "connected",
      });
    });
  });

  describe("updateTargetList", () => {
    it("nastaví vlastní seznam u vlastního propojení", async () => {
      vi.mocked(connectionRepo.findById).mockResolvedValue(makeConnection());
      vi.mocked(listRepo.findById).mockResolvedValue({ id: "list-1" } as List);

      await service.updateTargetList("user-1", "conn-1", "list-1");

      expect(listRepo.findById).toHaveBeenCalledWith("list-1", "user-1");
      expect(connectionRepo.updateTargetList).toHaveBeenCalledWith("conn-1", "user-1", "list-1");
    });

    it("cizí seznam odmítne", async () => {
      vi.mocked(connectionRepo.findById).mockResolvedValue(makeConnection());
      vi.mocked(listRepo.findById).mockResolvedValue(undefined);

      await expect(service.updateTargetList("user-1", "conn-1", "foreign-list")).rejects.toThrow(
        "List not found",
      );
      expect(connectionRepo.updateTargetList).not.toHaveBeenCalled();
    });

    it("cizí propojení odmítne", async () => {
      await expect(service.updateTargetList("user-1", "foreign-conn", null)).rejects.toThrow(
        "Connection not found",
      );
      expect(connectionRepo.updateTargetList).not.toHaveBeenCalled();
    });

    it("null seznam zruší bez ověřování", async () => {
      vi.mocked(connectionRepo.findById).mockResolvedValue(makeConnection());

      await service.updateTargetList("user-1", "conn-1", null);

      expect(listRepo.findById).not.toHaveBeenCalled();
      expect(connectionRepo.updateTargetList).toHaveBeenCalledWith("conn-1", "user-1", null);
    });
  });
});
