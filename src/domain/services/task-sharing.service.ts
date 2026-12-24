import type { SharedTask, SharedTaskCounterpart } from "../entities/shared-task";
import type { Task } from "../entities/task";
import type { ISharedTaskRepository } from "../repositories/shared-task.repository";
import type { IUserConnectionRepository } from "../repositories/user-connection.repository";
import type { ITaskRepository } from "../repositories/task.repository";
import type { IListRepository } from "../repositories/list.repository";
import type { IUserRepository } from "../repositories/user.repository";
import type { INotificationSender } from "../ports/notification-sender";

const SYNCED_FIELDS = ["dueDate", "dueDateEnd", "recurrence"] as const;

export class TaskSharingService {
  constructor(
    private readonly sharedTaskRepo: ISharedTaskRepository,
    private readonly connectionRepo: IUserConnectionRepository,
    private readonly taskRepo: ITaskRepository,
    private readonly listRepo: IListRepository,
    private readonly userRepo: IUserRepository,
    private readonly notificationSender: INotificationSender,
  ) {}

  async shareTask(taskId: string, userId: string, targetUserId: string): Promise<SharedTask> {
    const task = await this.taskRepo.findById(taskId, userId);
    if (!task) throw new Error("Task not found");

    const connection = await this.connectionRepo.findBetween(userId, targetUserId);
    if (!connection) throw new Error("Not connected with this user");

    // Sharing is idempotent – a repeated request returns the existing share (no second copy,
    // no second notification).
    const existing = await this.sharedTaskRepo.findBySourceTaskAndConnection(taskId, connection.id);
    if (existing) return existing;

    const targetListId = await this.resolveTargetListId(userId, targetUserId);
    if (!targetListId) throw new Error("No target list available");

    const maxSort = await this.taskRepo.findMaxSortOrder(targetListId);
    const targetTask = await this.taskRepo.create({
      userId: targetUserId,
      listId: targetListId,
      title: task.title,
      dueDate: task.dueDate,
      dueDateEnd: task.dueDateEnd,
      recurrence: task.recurrence,
      sortOrder: (maxSort ?? 0) + 1,
    });

    const shared = await this.sharedTaskRepo.create(connection.id, taskId, targetTask.id);
    if (!shared) {
      // A concurrent request shared the task first – drop our copy and return its share.
      await this.taskRepo.delete(targetTask.id, targetUserId);
      const winner = await this.sharedTaskRepo.findBySourceTaskAndConnection(taskId, connection.id);
      if (!winner) throw new Error("Task sharing failed");
      return winner;
    }

    await this.notificationSender.send(targetUserId, {
      type: "task_shared",
      taskId: targetTask.id,
      taskTitle: task.title,
    });

    return shared;
  }

  /**
   * Where the recipient wants shared tasks: the list set for this connection, else their
   * default list for sharing, else their default list. A configured list that no longer
   * exists (or isn't theirs) is skipped.
   */
  private async resolveTargetListId(userId: string, targetUserId: string): Promise<string | null> {
    const reverseConnection = await this.connectionRepo.findBetween(targetUserId, userId);
    const connectionListId = reverseConnection?.targetListId;
    if (connectionListId && (await this.listRepo.findById(connectionListId, targetUserId))) {
      return connectionListId;
    }

    const targetUser = await this.userRepo.findById(targetUserId);
    const sharingListId = targetUser?.sharingDefaultListId;
    if (sharingListId && (await this.listRepo.findById(sharingListId, targetUserId))) {
      return sharingListId;
    }

    const defaultList = await this.listRepo.findDefault(targetUserId);
    return defaultList?.id ?? null;
  }

  async unshareTask(sharedTaskId: string, userId: string): Promise<void> {
    const sharedTask = await this.sharedTaskRepo.findById(sharedTaskId);
    if (!sharedTask) throw new Error("Shared task not found");

    const sourceTask = await this.taskRepo.findById(sharedTask.sourceTaskId, userId);
    if (!sourceTask) throw new Error("Not authorized to unshare this task");

    await this.sharedTaskRepo.delete(sharedTaskId);
  }

  async getShareInfo(taskId: string, userId: string): Promise<SharedTask[]> {
    const task = await this.taskRepo.findById(taskId, userId);
    if (!task) throw new Error("Task not found");

    return this.sharedTaskRepo.findBySourceTask(taskId);
  }

  async getShareSource(taskId: string, userId: string): Promise<SharedTask | undefined> {
    const task = await this.taskRepo.findById(taskId, userId);
    if (!task) throw new Error("Task not found");

    return this.sharedTaskRepo.findByTargetTask(taskId);
  }

  /**
   * The other side of a share, for a task the caller owns. Only what sharing needs is
   * returned – the counterpart's notes, steps, tags or attachments are private to its owner.
   */
  async getSharedCopies(taskId: string, userId: string): Promise<SharedTaskCounterpart[]> {
    const shares = await this.getShareInfo(taskId, userId);
    const copies = await Promise.all(
      shares.map((share) => this.toCounterpart(share, share.targetTaskId)),
    );
    return copies.filter((copy): copy is SharedTaskCounterpart => copy !== null);
  }

  async getSharedOriginal(taskId: string, userId: string): Promise<SharedTaskCounterpart | null> {
    const share = await this.getShareSource(taskId, userId);
    if (!share) return null;
    return this.toCounterpart(share, share.sourceTaskId);
  }

  private async toCounterpart(
    share: SharedTask,
    counterpartTaskId: string,
  ): Promise<SharedTaskCounterpart | null> {
    const task = await this.taskRepo.findByIdUnchecked(counterpartTaskId);
    if (!task) return null;
    const user = await this.userRepo.findById(task.userId);
    if (!user) return null;
    return {
      id: share.id,
      createdAt: share.createdAt,
      user: { id: user.id, name: user.name, email: user.email, image: user.image },
      task: { id: task.id, title: task.title, isCompleted: task.isCompleted },
    };
  }

  async syncSharedFields(taskId: string, updatedFields: Partial<Task>): Promise<void> {
    const changedSyncFields: Partial<Pick<Task, "dueDate" | "dueDateEnd" | "recurrence">> = {};
    for (const field of SYNCED_FIELDS) {
      if (field in updatedFields) {
        changedSyncFields[field] = updatedFields[field] as string | null;
      }
    }
    if (Object.keys(changedSyncFields).length === 0) return;

    const shares = await this.sharedTaskRepo.findBySourceTask(taskId);
    if (shares.length === 0) return;

    for (const share of shares) {
      const targetTask = await this.taskRepo.findByIdUnchecked(share.targetTaskId);
      if (!targetTask) continue;

      // Only what really differs – an update that merely repeats the current values
      // neither writes nor notifies.
      const changes: typeof changedSyncFields = {};
      for (const field of SYNCED_FIELDS) {
        if (
          field in changedSyncFields &&
          (changedSyncFields[field] ?? null) !== targetTask[field]
        ) {
          changes[field] = changedSyncFields[field] ?? null;
        }
      }
      if (Object.keys(changes).length === 0) continue;

      await this.taskRepo.updateUnchecked(share.targetTaskId, changes);

      await this.notificationSender.send(targetTask.userId, {
        type: "shared_field_changed",
        taskId: share.targetTaskId,
        taskTitle: targetTask.title,
      });
    }
  }

  async evaluateCompletionRule(taskId: string, _userId: string): Promise<void> {
    // Determine if this task is a source or target of a share
    const shareAsTarget = await this.sharedTaskRepo.findByTargetTask(taskId);

    // Find the source task (the one with the rules)
    const sourceTaskId = shareAsTarget ? shareAsTarget.sourceTaskId : taskId;
    const shares = shareAsTarget
      ? await this.sharedTaskRepo.findBySourceTask(sourceTaskId)
      : await this.sharedTaskRepo.findBySourceTask(taskId);

    if (shares.length === 0) return; // Not a shared task

    const sourceTask = await this.taskRepo.findByIdUnchecked(sourceTaskId);
    if (!sourceTask) return;
    if (!sourceTask.shareCompletionMode) return; // No rule configured
    // A recurring task rolls to its next occurrence instead of being completed for good,
    // so there is nothing to complete or move for everyone
    if (sourceTask.recurrence) return;

    const mode = sourceTask.shareCompletionMode;
    const action = sourceTask.shareCompletionAction ?? "complete";

    // Check if condition is met
    if (mode === "all") {
      // Check source task
      if (!sourceTask.isCompleted) return;
      // Check all target tasks
      for (const share of shares) {
        const targetTask = await this.taskRepo.findByIdUnchecked(share.targetTaskId);
        if (targetTask && !targetTask.isCompleted) return;
      }
    }
    // mode === "any" — condition already met (someone just toggled complete)

    // Execute action
    if (action === "complete") {
      if (!sourceTask.isCompleted) {
        await this.taskRepo.updateUnchecked(sourceTaskId, {
          isCompleted: true,
          completedAt: new Date(),
        });
      }
      for (const share of shares) {
        const targetTask = await this.taskRepo.findByIdUnchecked(share.targetTaskId);
        if (targetTask && !targetTask.isCompleted) {
          await this.taskRepo.updateUnchecked(share.targetTaskId, {
            isCompleted: true,
            completedAt: new Date(),
          });
        }
      }
    } else if (action === "move" && sourceTask.shareCompletionListId) {
      if (!sourceTask.isCompleted) {
        await this.taskRepo.updateUnchecked(sourceTaskId, {
          listId: sourceTask.shareCompletionListId,
          isCompleted: true,
          completedAt: new Date(),
        });
      } else {
        await this.taskRepo.updateUnchecked(sourceTaskId, {
          listId: sourceTask.shareCompletionListId,
        });
      }
      for (const share of shares) {
        const targetTask = await this.taskRepo.findByIdUnchecked(share.targetTaskId);
        if (targetTask && !targetTask.isCompleted) {
          await this.taskRepo.updateUnchecked(share.targetTaskId, {
            isCompleted: true,
            completedAt: new Date(),
          });
        }
      }
    }
  }

  async notifyOwnerAction(taskId: string, action: "completed" | "deleted"): Promise<void> {
    const shares = await this.sharedTaskRepo.findBySourceTask(taskId);

    for (const share of shares) {
      const targetTask = await this.taskRepo.findByIdUnchecked(share.targetTaskId);
      if (!targetTask) continue;

      await this.notificationSender.send(targetTask.userId, {
        type: action === "completed" ? "owner_completed" : "owner_deleted",
        taskId: share.targetTaskId,
        taskTitle: targetTask.title,
      });
    }
  }
}
