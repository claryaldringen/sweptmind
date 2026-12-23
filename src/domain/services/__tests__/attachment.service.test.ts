import { describe, it, expect, vi, beforeEach } from "vitest";
import { AttachmentService } from "../attachment.service";
import type { UploadAttachmentInput } from "../attachment.service";
import { SubscriptionService } from "../subscription.service";
import type { IAttachmentRepository } from "../../repositories/attachment.repository";
import type { ITaskRepository } from "../../repositories/task.repository";
import type { IBlobStorage } from "../../ports/blob-storage";
import type { TaskAttachment } from "../../entities/task-attachment";
import type { Task } from "../../entities/task";

function makeAttachment(overrides: Partial<TaskAttachment> = {}): TaskAttachment {
  return {
    id: "att-1",
    taskId: "task-1",
    fileName: "photo.jpg",
    fileSize: 1024,
    mimeType: "image/jpeg",
    blobUrl: "/uploads/attachments/user-1/task-1/stored.jpg",
    createdAt: new Date("2026-01-01"),
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    userId: "user-1",
    listId: "list-1",
    locationId: null,
    locationRadius: null,
    title: "Test task",
    notes: null,
    isCompleted: false,
    completedAt: null,
    dueDate: null,
    dueDateEnd: null,
    reminderAt: null,
    recurrence: null,
    deviceContext: null,
    blockedByTaskId: null,
    shareCompletionMode: null,
    shareCompletionAction: null,
    shareCompletionListId: null,
    forceCalendarSync: false,
    skipMissedRecurrence: false,
    sortOrder: 0,
    createdAt: new Date("2024-01-01"),
    updatedAt: new Date("2024-01-01"),
    ...overrides,
  };
}

function makeAttachmentRepo(overrides: Partial<IAttachmentRepository> = {}): IAttachmentRepository {
  return {
    findByTaskId: vi.fn().mockResolvedValue([]),
    findByTaskIds: vi.fn().mockResolvedValue(new Map()),
    findById: vi.fn().mockResolvedValue(undefined),
    create: vi.fn(),
    delete: vi.fn(),
    getTotalSizeByUser: vi.fn().mockResolvedValue(0),
    findBlobUrlsByUser: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

function makeTaskRepo(overrides: Partial<ITaskRepository> = {}): ITaskRepository {
  return {
    findById: vi.fn().mockResolvedValue(undefined),
    findByList: vi.fn().mockResolvedValue([]),
    findPlanned: vi.fn().mockResolvedValue([]),
    findMaxSortOrder: vi.fn().mockResolvedValue(undefined),
    findMinSortOrder: vi.fn().mockResolvedValue(undefined),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    updateSortOrder: vi.fn(),
    countActiveByList: vi.fn().mockResolvedValue(0),
    countActiveByListIds: vi.fn().mockResolvedValue(new Map()),
    countVisibleByList: vi.fn().mockResolvedValue(0),
    countVisibleByListIds: vi.fn().mockResolvedValue(new Map()),
    findByListId: vi.fn().mockResolvedValue([]),
    findByTagId: vi.fn().mockResolvedValue([]),
    findWithLocation: vi.fn().mockResolvedValue([]),
    findContextTasks: vi.fn().mockResolvedValue([]),
    findDependentTaskIds: vi.fn().mockResolvedValue([]),
    countDependentByTaskIds: vi.fn().mockResolvedValue(new Map()),
    searchTasks: vi.fn().mockResolvedValue([]),
    findByUser: vi.fn().mockResolvedValue([]),
    findActiveByUser: vi.fn().mockResolvedValue([]),
    findCompletedByUser: vi.fn().mockResolvedValue([]),
    deleteMany: vi.fn(),
    updateMany: vi.fn(),
    findByIdUnchecked: vi.fn(),
    updateUnchecked: vi.fn(),
    ...overrides,
  };
}

function makeSubscriptionService(isPremium = true): SubscriptionService {
  const svc = {
    isPremium: vi.fn().mockResolvedValue(isPremium),
    getSubscription: vi.fn().mockResolvedValue(undefined),
    activateBankTransfer: vi.fn(),
    handleStripeSubscriptionUpdate: vi.fn(),
  } as unknown as SubscriptionService;
  return svc;
}

function makeUpload(overrides: Partial<UploadAttachmentInput> = {}): UploadAttachmentInput {
  return {
    taskId: "task-1",
    fileName: "photo.jpg",
    declaredMimeType: "image/jpeg",
    data: Buffer.from("jpeg bytes"),
    ...overrides,
  };
}

function makeBlobStorage(): IBlobStorage {
  return {
    save: vi.fn().mockImplementation(async (path: string) => `/uploads/${path}`),
    open: vi.fn().mockResolvedValue(null),
    delete: vi.fn().mockResolvedValue(undefined),
  };
}

describe("AttachmentService", () => {
  let attachmentRepo: IAttachmentRepository;
  let taskRepo: ITaskRepository;
  let subscriptionService: SubscriptionService;
  let blobStorage: IBlobStorage;
  let service: AttachmentService;

  beforeEach(() => {
    attachmentRepo = makeAttachmentRepo();
    taskRepo = makeTaskRepo();
    subscriptionService = makeSubscriptionService(true);
    blobStorage = makeBlobStorage();
    service = new AttachmentService(attachmentRepo, taskRepo, subscriptionService, blobStorage);
  });

  describe("getByTaskId", () => {
    it("vrati prilohy pro libovolneho uzivatele (free i premium)", async () => {
      const attachments = [makeAttachment(), makeAttachment({ id: "att-2" })];
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask());
      vi.mocked(attachmentRepo.findByTaskId).mockResolvedValue(attachments);

      const result = await service.getByTaskId("task-1", "user-1");

      expect(result).toEqual(attachments);
      expect(taskRepo.findById).toHaveBeenCalledWith("task-1", "user-1");
      expect(attachmentRepo.findByTaskId).toHaveBeenCalledWith("task-1");
    });

    it("vyhodi chybu pokud task nepatri uzivateli", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(undefined);

      await expect(service.getByTaskId("task-1", "other-user")).rejects.toThrow("Task not found");
    });
  });

  describe("upload", () => {
    beforeEach(() => {
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask());
      vi.mocked(attachmentRepo.create).mockImplementation(async (input) =>
        makeAttachment({ ...input }),
      );
    });

    it("ulozi soubor pod nahodnym jmenem a zalozi zaznam s puvodnim nazvem", async () => {
      const result = await service.upload("user-1", makeUpload({ fileName: "Dovolená 2026.JPG" }));

      const [path, data] = vi.mocked(blobStorage.save).mock.calls[0];
      expect(path).toMatch(/^attachments\/user-1\/task-1\/[0-9a-f-]{36}\.jpg$/);
      expect(data.toString()).toBe("jpeg bytes");
      expect(attachmentRepo.create).toHaveBeenCalledWith({
        taskId: "task-1",
        fileName: "Dovolená 2026.JPG",
        fileSize: Buffer.byteLength("jpeg bytes"),
        mimeType: "image/jpeg",
        blobUrl: `/uploads/${path}`,
      });
      expect(result.blobUrl).toBe(`/uploads/${path}`);
    });

    it("nazev od klienta se do cesty na disku nedostane", async () => {
      await service.upload("user-1", makeUpload({ fileName: "../../../etc/cron.d/evil.txt" }));

      const [path] = vi.mocked(blobStorage.save).mock.calls[0];
      expect(path).toMatch(/^attachments\/user-1\/task-1\/[0-9a-f-]{36}\.txt$/);
      expect(vi.mocked(attachmentRepo.create).mock.calls[0][0].fileName).toBe("evil.txt");
    });

    it("velikost bere ze skutecnych bajtu a typ z pripony", async () => {
      await service.upload(
        "user-1",
        makeUpload({
          fileName: "report.pdf",
          declaredMimeType: "application/octet-stream",
          data: Buffer.alloc(4321),
        }),
      );

      expect(attachmentRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ fileSize: 4321, mimeType: "application/pdf" }),
      );
    });

    it("vyhodi chybu pokud task nepatri uzivateli", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(undefined);

      await expect(service.upload("other-user", makeUpload())).rejects.toThrow("Task not found");
      expect(blobStorage.save).not.toHaveBeenCalled();
    });

    it("vyhodi chybu pokud uzivatel neni premium", async () => {
      service = new AttachmentService(
        attachmentRepo,
        taskRepo,
        makeSubscriptionService(false),
        blobStorage,
      );

      await expect(service.upload("user-1", makeUpload())).rejects.toMatchObject({
        code: "PREMIUM_REQUIRED",
      });
      expect(blobStorage.save).not.toHaveBeenCalled();
    });

    it("vyhodi chybu pokud soubor presahuje 10 MB", async () => {
      await expect(
        service.upload("user-1", makeUpload({ data: Buffer.alloc(10 * 1024 * 1024 + 1) })),
      ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
      expect(blobStorage.save).not.toHaveBeenCalled();
    });

    it("vyhodi chybu pro prazdny soubor", async () => {
      await expect(
        service.upload("user-1", makeUpload({ data: Buffer.alloc(0) })),
      ).rejects.toMatchObject({ code: "FILE_EMPTY" });
    });

    it("vyhodi chybu pokud celkove uloziste presahne 1 GB", async () => {
      vi.mocked(attachmentRepo.getTotalSizeByUser).mockResolvedValue(1024 * 1024 * 1024 - 100);

      await expect(
        service.upload("user-1", makeUpload({ data: Buffer.alloc(200) })),
      ).rejects.toMatchObject({ code: "STORAGE_FULL" });
      expect(blobStorage.save).not.toHaveBeenCalled();
    });

    it.each([
      ["page.html", "text/html"],
      ["page.html", "text/plain"],
      ["image.svg", "image/svg+xml"],
      ["image.svg", "image/png"],
      ["photo.png", "text/html"],
      ["photo.png", "image/svg+xml"],
      ["script.js", "text/javascript"],
      ["program.exe", "application/x-executable"],
      ["photo.png", "application/x-executable"],
      ["bez-pripony", "image/png"],
    ])("odmitne %s deklarovany jako %s", async (fileName, declaredMimeType) => {
      await expect(
        service.upload("user-1", makeUpload({ fileName, declaredMimeType })),
      ).rejects.toMatchObject({ code: "FILE_TYPE_NOT_ALLOWED" });
      expect(blobStorage.save).not.toHaveBeenCalled();
    });

    it("pri selhani zapisu do DB soubor zase smaze", async () => {
      vi.mocked(attachmentRepo.create).mockRejectedValue(new Error("db down"));

      await expect(service.upload("user-1", makeUpload())).rejects.toThrow("db down");

      const [path] = vi.mocked(blobStorage.save).mock.calls[0];
      expect(blobStorage.delete).toHaveBeenCalledWith(`/uploads/${path}`);
    });
  });

  describe("getDownloadUrl", () => {
    it("vrati cestu na autentizovanou routu, ne na soubor", async () => {
      vi.mocked(attachmentRepo.findById).mockResolvedValue(makeAttachment());
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask());

      expect(await service.getDownloadUrl("att-1", "user-1")).toBe("/api/attachments/att-1");
    });

    it("vyhodi chybu pro cizi prilohu", async () => {
      vi.mocked(attachmentRepo.findById).mockResolvedValue(makeAttachment());
      vi.mocked(taskRepo.findById).mockResolvedValue(undefined);

      await expect(service.getDownloadUrl("att-1", "other-user")).rejects.toThrow("Task not found");
    });
  });

  describe("download", () => {
    function stubStoredFile(content = "obsah") {
      vi.mocked(blobStorage.open).mockResolvedValue({
        stream: new Response(content).body!,
        size: Buffer.byteLength(content),
      });
    }

    beforeEach(() => {
      vi.mocked(attachmentRepo.findById).mockResolvedValue(makeAttachment());
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask());
    });

    it("vrati obsah vlastni prilohy i bez premium", async () => {
      service = new AttachmentService(
        attachmentRepo,
        taskRepo,
        makeSubscriptionService(false),
        blobStorage,
      );
      stubStoredFile();

      const result = await service.download("att-1", "user-1");

      expect(blobStorage.open).toHaveBeenCalledWith(
        "/uploads/attachments/user-1/task-1/stored.jpg",
      );
      expect(result).toMatchObject({
        kind: "file",
        fileName: "photo.jpg",
        contentType: "image/jpeg",
        size: 5,
      });
    });

    it("nebezpecny typ vyda jako application/octet-stream, at je ulozeny typ jakykoli", async () => {
      vi.mocked(attachmentRepo.findById).mockResolvedValue(
        makeAttachment({ fileName: "page.html", mimeType: "text/html" }),
      );
      stubStoredFile("<script>alert(1)</script>");

      const result = await service.download("att-1", "user-1");

      expect(result).toMatchObject({ kind: "file", contentType: "application/octet-stream" });
    });

    it("vyhodi chybu pokud priloha neexistuje", async () => {
      vi.mocked(attachmentRepo.findById).mockResolvedValue(undefined);

      await expect(service.download("att-1", "user-1")).rejects.toMatchObject({
        code: "ATTACHMENT_NOT_FOUND",
      });
    });

    it("vyhodi chybu pokud task nepatri uzivateli", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(undefined);

      await expect(service.download("att-1", "other-user")).rejects.toThrow("Task not found");
      expect(blobStorage.open).not.toHaveBeenCalled();
    });

    it("necte soubor mimo slozku uzivatele (podvrzeny zaznam)", async () => {
      for (const blobUrl of [
        "/uploads/attachments/victim/task-9/secret.pdf",
        "/uploads/attachments/user-1/../victim/task-9/secret.pdf",
        "/etc/passwd",
        "https://evil.example.com/x",
      ]) {
        vi.mocked(attachmentRepo.findById).mockResolvedValue(makeAttachment({ blobUrl }));

        await expect(service.download("att-1", "user-1")).rejects.toMatchObject({
          code: "ATTACHMENT_NOT_FOUND",
        });
      }
      expect(blobStorage.open).not.toHaveBeenCalled();
    });

    it("vyhodi chybu pokud soubor na disku chybi", async () => {
      await expect(service.download("att-1", "user-1")).rejects.toMatchObject({
        code: "ATTACHMENT_NOT_FOUND",
      });
    });

    it("starou prilohu z Vercel Blob vrati jako presmerovani", async () => {
      const blobUrl = "https://abc123.public.blob.vercel-storage.com/attachments/photo.jpg";
      vi.mocked(attachmentRepo.findById).mockResolvedValue(makeAttachment({ blobUrl }));

      expect(await service.download("att-1", "user-1")).toEqual({ kind: "redirect", url: blobUrl });
      expect(blobStorage.open).not.toHaveBeenCalled();
    });
  });

  describe("deleteAttachment", () => {
    beforeEach(() => {
      vi.mocked(attachmentRepo.findById).mockResolvedValue(makeAttachment());
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask());
    });

    it("smaze vlastni prilohu (soubor + DB) i bez premium", async () => {
      service = new AttachmentService(
        attachmentRepo,
        taskRepo,
        makeSubscriptionService(false),
        blobStorage,
      );

      await service.deleteAttachment("att-1", "user-1");

      expect(blobStorage.delete).toHaveBeenCalledWith(
        "/uploads/attachments/user-1/task-1/stored.jpg",
      );
      expect(attachmentRepo.delete).toHaveBeenCalledWith("att-1");
    });

    it("nesmaze nic pokud task nepatri uzivateli", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(undefined);

      await expect(service.deleteAttachment("att-1", "other-user")).rejects.toThrow(
        "Task not found",
      );
      expect(blobStorage.delete).not.toHaveBeenCalled();
      expect(attachmentRepo.delete).not.toHaveBeenCalled();
    });

    it("soubor mimo slozku uzivatele nemaze, zaznam ano", async () => {
      for (const blobUrl of [
        "/uploads/attachments/victim/task-9/secret.pdf",
        "/uploads/attachments/user-1/../victim/task-9/secret.pdf",
        "https://abc123.public.blob.vercel-storage.com/attachments/photo.jpg",
      ]) {
        vi.mocked(attachmentRepo.findById).mockResolvedValue(makeAttachment({ blobUrl }));

        await service.deleteAttachment("att-1", "user-1");
      }

      expect(blobStorage.delete).not.toHaveBeenCalled();
      expect(attachmentRepo.delete).toHaveBeenCalledTimes(3);
    });
  });

  describe("deleteFilesForTasks", () => {
    it("smaze soubory vsech priloh zadanych ukolu", async () => {
      vi.mocked(attachmentRepo.findByTaskIds).mockResolvedValue(
        new Map([
          [
            "task-1",
            [
              makeAttachment({ id: "a", blobUrl: "/uploads/attachments/user-1/task-1/a.jpg" }),
              makeAttachment({ id: "b", blobUrl: "/uploads/attachments/user-1/task-1/b.pdf" }),
            ],
          ],
          [
            "task-2",
            [
              makeAttachment({
                id: "c",
                taskId: "task-2",
                blobUrl: "/uploads/attachments/user-1/task-2/c.zip",
              }),
            ],
          ],
          ["task-3", []],
        ]),
      );

      const removed = await service.deleteFilesForTasks("user-1", ["task-1", "task-2", "task-3"]);

      expect(attachmentRepo.findByTaskIds).toHaveBeenCalledWith(["task-1", "task-2", "task-3"]);
      expect(removed).toBe(3);
      expect(blobStorage.delete).toHaveBeenCalledWith("/uploads/attachments/user-1/task-1/a.jpg");
      expect(blobStorage.delete).toHaveBeenCalledWith("/uploads/attachments/user-1/task-1/b.pdf");
      expect(blobStorage.delete).toHaveBeenCalledWith("/uploads/attachments/user-1/task-2/c.zip");
      // Rows go with the tasks (cascade)
      expect(attachmentRepo.delete).not.toHaveBeenCalled();
    });

    it("bez ukolu se na nic nepta", async () => {
      expect(await service.deleteFilesForTasks("user-1", [])).toBe(0);
      expect(attachmentRepo.findByTaskIds).not.toHaveBeenCalled();
    });

    it("vynecha soubory mimo slozku uzivatele a stare URL", async () => {
      vi.mocked(attachmentRepo.findByTaskIds).mockResolvedValue(
        new Map([
          [
            "task-1",
            [
              makeAttachment({ id: "a", blobUrl: "/uploads/attachments/victim/task-9/x.pdf" }),
              makeAttachment({
                id: "b",
                blobUrl: "https://abc123.public.blob.vercel-storage.com/attachments/photo.jpg",
              }),
              makeAttachment({ id: "c", blobUrl: "/uploads/attachments/user-1/task-1/c.jpg" }),
            ],
          ],
        ]),
      );

      expect(await service.deleteFilesForTasks("user-1", ["task-1"])).toBe(1);
      expect(blobStorage.delete).toHaveBeenCalledTimes(1);
      expect(blobStorage.delete).toHaveBeenCalledWith("/uploads/attachments/user-1/task-1/c.jpg");
    });

    it("chyba pri mazani jednoho souboru nezastavi ostatni", async () => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(attachmentRepo.findByTaskIds).mockResolvedValue(
        new Map([
          [
            "task-1",
            [
              makeAttachment({ id: "a", blobUrl: "/uploads/attachments/user-1/task-1/a.jpg" }),
              makeAttachment({ id: "b", blobUrl: "/uploads/attachments/user-1/task-1/b.jpg" }),
            ],
          ],
        ]),
      );
      vi.mocked(blobStorage.delete).mockRejectedValueOnce(new Error("EACCES"));

      expect(await service.deleteFilesForTasks("user-1", ["task-1"])).toBe(1);
      expect(blobStorage.delete).toHaveBeenCalledTimes(2);
      consoleError.mockRestore();
    });
  });
});
