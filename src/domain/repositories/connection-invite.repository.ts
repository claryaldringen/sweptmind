import type { ConnectionInvite } from "../entities/connection-invite";

export interface IConnectionInviteRepository {
  create(fromUserId: string, taskId?: string): Promise<ConnectionInvite>;
  findByToken(token: string): Promise<ConnectionInvite | undefined>;
  /**
   * Atomically marks a still pending, unexpired invite as accepted. Returns undefined when
   * the invite is no longer available (already used, expired or missing).
   */
  accept(token: string, acceptedByUserId: string): Promise<ConnectionInvite | undefined>;
  /** Puts an accepted invite back to pending (the connection could not be created). */
  release(token: string): Promise<void>;
  findByUser(userId: string): Promise<ConnectionInvite[]>;
  delete(id: string, userId: string): Promise<void>;
}
