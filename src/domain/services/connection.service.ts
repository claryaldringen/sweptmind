import type { ConnectionInvite } from "../entities/connection-invite";
import type { UserConnection, ConnectionWithUser } from "../entities/user-connection";
import type { IConnectionInviteRepository } from "../repositories/connection-invite.repository";
import type { IUserConnectionRepository } from "../repositories/user-connection.repository";
import type { IListRepository } from "../repositories/list.repository";
import type { IUserRepository } from "../repositories/user.repository";
import type { INotificationSender } from "../ports/notification-sender";
import type { TaskSharingService } from "./task-sharing.service";
import { conflict, invalid, notFound } from "../errors";

/**
 * What the invite page shows. `viewer` says what the person looking at it can do:
 * - `anonymous` – not signed in (has to log in or register first)
 * - `own` – it's their own invite
 * - `connected` – already connected with the inviter
 * - `can_accept` – may accept
 */
export type InvitePreview =
  | { status: "invalid" }
  | {
      status: "valid";
      /** Inviter's name or e-mail; null when neither is known. */
      inviterName: string | null;
      viewer: "anonymous" | "own" | "connected" | "can_accept";
    };

export class ConnectionService {
  private taskSharingService: TaskSharingService | null = null;

  constructor(
    private readonly inviteRepo: IConnectionInviteRepository,
    private readonly connectionRepo: IUserConnectionRepository,
    private readonly listRepo: IListRepository,
    private readonly userRepo: IUserRepository,
    private readonly notificationSender: INotificationSender,
  ) {}

  setTaskSharingService(service: TaskSharingService): void {
    this.taskSharingService = service;
  }

  async createInvite(userId: string, taskId?: string): Promise<ConnectionInvite> {
    return this.inviteRepo.create(userId, taskId);
  }

  async getInvites(userId: string): Promise<ConnectionInvite[]> {
    return this.inviteRepo.findByUser(userId);
  }

  async cancelInvite(inviteId: string, userId: string): Promise<void> {
    await this.inviteRepo.delete(inviteId, userId);
  }

  /** An invite can be accepted only while it is pending and not expired. */
  private isUsable(invite: ConnectionInvite, now = new Date()): boolean {
    return invite.status === "pending" && invite.expiresAt >= now;
  }

  async getInvitePreview(token: string, viewerUserId: string | null): Promise<InvitePreview> {
    const invite = await this.inviteRepo.findByToken(token);
    if (!invite || !this.isUsable(invite)) return { status: "invalid" };

    const inviter = await this.userRepo.findById(invite.fromUserId);
    const inviterName = inviter?.name ?? inviter?.email ?? null;

    let viewer: "anonymous" | "own" | "connected" | "can_accept" = "can_accept";
    if (!viewerUserId) {
      viewer = "anonymous";
    } else if (viewerUserId === invite.fromUserId) {
      viewer = "own";
    } else if (await this.connectionRepo.findBetween(invite.fromUserId, viewerUserId)) {
      viewer = "connected";
    }

    return { status: "valid", inviterName, viewer };
  }

  async acceptInvite(token: string, userId: string): Promise<UserConnection> {
    const invite = await this.inviteRepo.findByToken(token);
    if (!invite) throw notFound("invite");
    if (invite.status !== "pending") throw conflict("INVITE_USED", "Invite already used");
    if (invite.fromUserId === userId)
      throw invalid("SELF_CONNECTION", "Cannot connect with yourself");
    if (!this.isUsable(invite)) throw conflict("INVITE_EXPIRED", "Invite expired");

    const existing = await this.connectionRepo.findBetween(invite.fromUserId, userId);
    if (existing) throw conflict("ALREADY_CONNECTED", "Already connected");

    // The claim is atomic (pending → accepted in one conditional update), so of two people
    // racing on the same token only one gets through.
    const accepted = await this.inviteRepo.accept(token, userId);
    if (!accepted) throw conflict("INVITE_USED", "Invite already used");

    let connection: UserConnection;
    try {
      connection = await this.connectionRepo.create(invite.fromUserId, userId);
    } catch (err) {
      await this.inviteRepo.release(token);
      throw err;
    }

    const accepter = await this.userRepo.findById(userId);
    await this.notificationSender.send(invite.fromUserId, {
      type: "invite_accepted",
      userName: accepter?.name ?? accepter?.email ?? null,
    });

    // Auto-share the task that triggered the invite
    if (invite.taskId && this.taskSharingService) {
      try {
        await this.taskSharingService.shareTask(invite.taskId, invite.fromUserId, userId);
      } catch {
        // Task may have been deleted — don't fail the connection
      }
    }

    return connection;
  }

  async getConnections(userId: string): Promise<ConnectionWithUser[]> {
    return this.connectionRepo.findByUser(userId);
  }

  async disconnect(userId: string, connectedUserId: string): Promise<void> {
    await this.connectionRepo.delete(userId, connectedUserId);
  }

  async updateTargetList(
    userId: string,
    connectionId: string,
    listId: string | null,
  ): Promise<void> {
    const connection = await this.connectionRepo.findById(connectionId, userId);
    if (!connection) throw notFound("connection");
    if (listId) {
      const list = await this.listRepo.findById(listId, userId);
      if (!list) throw notFound("list");
    }
    await this.connectionRepo.updateTargetList(connectionId, userId, listId);
  }
}
