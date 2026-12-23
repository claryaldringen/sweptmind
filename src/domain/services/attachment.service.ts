import type { TaskAttachment } from "../entities/task-attachment";
import type { IAttachmentRepository } from "../repositories/attachment.repository";
import type { ITaskRepository } from "../repositories/task.repository";
import type { IBlobStorage } from "../ports/blob-storage";
import type { SubscriptionService } from "./subscription.service";
import {
  buildStoragePath,
  isLegacyRemoteUrl,
  isOwnStoredFile,
  resolveUploadType,
  safeContentType,
  sanitizeFileName,
} from "./attachment-files";

export const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_TOTAL_STORAGE = 1024 * 1024 * 1024; // 1 GB

export type AttachmentErrorCode =
  | "TASK_NOT_FOUND"
  | "ATTACHMENT_NOT_FOUND"
  | "PREMIUM_REQUIRED"
  | "FILE_TYPE_NOT_ALLOWED"
  | "FILE_EMPTY"
  | "FILE_TOO_LARGE"
  | "STORAGE_FULL";

const ERROR_MESSAGES: Record<AttachmentErrorCode, string> = {
  TASK_NOT_FOUND: "Task not found",
  ATTACHMENT_NOT_FOUND: "Attachment not found",
  PREMIUM_REQUIRED: "Premium subscription required",
  FILE_TYPE_NOT_ALLOWED: "File type not allowed",
  FILE_EMPTY: "File is empty",
  FILE_TOO_LARGE: "File size exceeds 10 MB",
  STORAGE_FULL: "Storage limit exceeded",
};

export class AttachmentError extends Error {
  constructor(readonly code: AttachmentErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "AttachmentError";
  }
}

export interface UploadAttachmentInput {
  taskId: string;
  /** Name as the client sent it; kept (cleaned up) for display only */
  fileName: string;
  /** Type as the client declared it; only ever used to refuse a file */
  declaredMimeType?: string | null;
  data: Buffer;
}

export type AttachmentDownload =
  | {
      kind: "file";
      fileName: string;
      contentType: string;
      size: number;
      stream: ReadableStream<Uint8Array>;
    }
  /** A file from before the move to our own disk, still sitting at Vercel Blob */
  | { kind: "redirect"; url: string };

export class AttachmentService {
  constructor(
    private readonly attachmentRepo: IAttachmentRepository,
    private readonly taskRepo: ITaskRepository,
    private readonly subscriptionService: SubscriptionService,
    private readonly blobStorage: IBlobStorage,
  ) {}

  private async verifyTaskOwnership(taskId: string, userId: string): Promise<void> {
    const task = await this.taskRepo.findById(taskId, userId);
    if (!task) throw new AttachmentError("TASK_NOT_FOUND");
  }

  /** The attachment, if it hangs on a task of this user */
  private async findOwned(attachmentId: string, userId: string): Promise<TaskAttachment> {
    const attachment = await this.attachmentRepo.findById(attachmentId);
    if (!attachment) throw new AttachmentError("ATTACHMENT_NOT_FOUND");
    await this.verifyTaskOwnership(attachment.taskId, userId);
    return attachment;
  }

  async getByTaskId(taskId: string, userId: string): Promise<TaskAttachment[]> {
    await this.verifyTaskOwnership(taskId, userId);
    return this.attachmentRepo.findByTaskId(taskId);
  }

  /**
   * The whole upload: checks, the file on disk and the database row. The size is taken from
   * the bytes received and the file gets a random name — nothing the client says ends up in
   * the path. Uploading is the only attachment operation that needs Premium.
   */
  async upload(userId: string, input: UploadAttachmentInput): Promise<TaskAttachment> {
    await this.verifyTaskOwnership(input.taskId, userId);

    if (!(await this.subscriptionService.isPremium(userId))) {
      throw new AttachmentError("PREMIUM_REQUIRED");
    }

    const fileName = sanitizeFileName(input.fileName);
    const type = resolveUploadType(fileName, input.declaredMimeType);
    if (!type) throw new AttachmentError("FILE_TYPE_NOT_ALLOWED");

    const fileSize = input.data.byteLength;
    if (fileSize === 0) throw new AttachmentError("FILE_EMPTY");
    if (fileSize > MAX_ATTACHMENT_SIZE) throw new AttachmentError("FILE_TOO_LARGE");

    const totalSize = await this.attachmentRepo.getTotalSizeByUser(userId);
    if (totalSize + fileSize > MAX_TOTAL_STORAGE) throw new AttachmentError("STORAGE_FULL");

    const blobUrl = await this.blobStorage.save(
      buildStoragePath(userId, input.taskId, type.extension),
      input.data,
    );

    try {
      return await this.attachmentRepo.create({
        taskId: input.taskId,
        fileName,
        fileSize,
        mimeType: type.mimeType,
        blobUrl,
      });
    } catch (err) {
      // No row, no file — otherwise it would stay on disk with nothing pointing at it
      await this.blobStorage.delete(blobUrl).catch((cleanupErr) => {
        console.error("[attachments] orphaned file not removed:", blobUrl, cleanupErr);
      });
      throw err;
    }
  }

  /** Where the client downloads the attachment from (the route checks the session again) */
  async getDownloadUrl(attachmentId: string, userId: string): Promise<string> {
    const attachment = await this.findOwned(attachmentId, userId);
    return `/api/attachments/${encodeURIComponent(attachment.id)}`;
  }

  /** Content of the user's own attachment. Works without Premium. */
  async download(attachmentId: string, userId: string): Promise<AttachmentDownload> {
    const attachment = await this.findOwned(attachmentId, userId);

    if (isLegacyRemoteUrl(attachment.blobUrl)) {
      return { kind: "redirect", url: attachment.blobUrl };
    }
    if (!isOwnStoredFile(attachment.blobUrl, userId)) {
      throw new AttachmentError("ATTACHMENT_NOT_FOUND");
    }

    const blob = await this.blobStorage.open(attachment.blobUrl);
    if (!blob) throw new AttachmentError("ATTACHMENT_NOT_FOUND");

    return {
      kind: "file",
      fileName: sanitizeFileName(attachment.fileName),
      contentType: safeContentType(attachment.fileName),
      size: blob.size,
      stream: blob.stream,
    };
  }

  /** Deletes the user's own attachment. Works without Premium. */
  async deleteAttachment(attachmentId: string, userId: string): Promise<void> {
    const attachment = await this.findOwned(attachmentId, userId);

    // A reference outside the user's folder (legacy URL, a row forged in the past) is only forgotten
    if (isOwnStoredFile(attachment.blobUrl, userId)) {
      await this.blobStorage.delete(attachment.blobUrl);
    }
    await this.attachmentRepo.delete(attachmentId);
  }

  /**
   * Removes the files of all attachments of the given tasks. The rows disappear with the
   * tasks (ON DELETE CASCADE), the files don't — so call this BEFORE deleting the tasks,
   * while the rows still say where the files are. A file that can't be removed is logged
   * and skipped; deleting tasks must not fail on it. Returns the number of files removed.
   */
  async deleteFilesForTasks(userId: string, taskIds: string[]): Promise<number> {
    if (taskIds.length === 0) return 0;

    const byTask = await this.attachmentRepo.findByTaskIds(taskIds);
    let removed = 0;
    for (const attachments of byTask.values()) {
      for (const attachment of attachments) {
        if (!isOwnStoredFile(attachment.blobUrl, userId)) continue;
        try {
          await this.blobStorage.delete(attachment.blobUrl);
          removed++;
        } catch (err) {
          console.error("[attachments] file not deleted:", attachment.blobUrl, err);
        }
      }
    }
    return removed;
  }
}
