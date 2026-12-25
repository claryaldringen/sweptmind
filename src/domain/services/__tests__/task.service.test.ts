import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { TaskService } from "../task.service";
import type { ITaskRepository, ITaskBatchRepository } from "../../repositories/task.repository";
import type { ILocationRepository } from "../../repositories/location.repository";
import type { IListRepository } from "../../repositories/list.repository";
import type { IStepRepository } from "../../repositories/step.repository";
import type { Task, Step } from "../../entities/task";
import type { List } from "../../entities/list";
import type { TaskSharingService } from "../task-sharing.service";
import type { ITagRepository } from "../../repositories/tag.repository";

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

function makeList(overrides: Partial<List> = {}): List {
  return {
    id: "list-1",
    userId: "user-1",
    groupId: null,
    locationId: null,
    locationRadius: null,
    deviceContext: null,
    name: "Tasks",
    icon: null,
    themeColor: null,
    isDefault: true,
    sortOrder: 0,
    createdAt: new Date("2024-01-01"),
    updatedAt: new Date("2024-01-01"),
    ...overrides,
  };
}

function makeListRepo(overrides: Partial<IListRepository> = {}): IListRepository {
  return {
    findDefault: vi.fn().mockResolvedValue(undefined),
    findById: vi.fn().mockImplementation(async (id: string) => makeList({ id })),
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

function makeStep(overrides: Partial<Step> = {}): Step {
  return {
    id: "step-1",
    taskId: "task-1",
    title: "Step title",
    isCompleted: false,
    sortOrder: 0,
    createdAt: new Date("2024-01-01"),
    ...overrides,
  };
}

function makeStepRepo(overrides: Partial<IStepRepository> = {}): IStepRepository {
  return {
    findById: vi.fn().mockResolvedValue(undefined),
    findByTask: vi.fn().mockResolvedValue([]),
    findByTaskIds: vi.fn().mockResolvedValue(new Map()),
    findMaxSortOrder: vi.fn().mockResolvedValue(undefined),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
    reorder: vi.fn(),
    ...overrides,
  };
}

type TaskRepo = ITaskRepository & ITaskBatchRepository;

function makeRepo(overrides: Partial<TaskRepo> = {}): TaskRepo {
  return {
    findByIds: vi
      .fn()
      .mockImplementation(async (ids: string[]) => ids.map((id) => makeTask({ id }))),
    createMany: vi.fn().mockResolvedValue(undefined),
    createWithStepsAndTags: vi.fn(),
    replaceWithTasks: vi.fn().mockResolvedValue(undefined),
    updateSortOrders: vi.fn().mockResolvedValue(undefined),
    findById: vi.fn().mockImplementation(async (id: string) => makeTask({ id })),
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

describe("TaskService", () => {
  let repo: TaskRepo;
  let service: TaskService;

  beforeEach(() => {
    repo = makeRepo();
    service = new TaskService(repo, makeListRepo());
  });

  describe("create", () => {
    it("vypočítá sortOrder z minima - 1 (nové úkoly nahoře)", async () => {
      vi.mocked(repo.findMinSortOrder).mockResolvedValue(3);
      const created = makeTask({ sortOrder: 2 });
      vi.mocked(repo.create).mockResolvedValue(created);

      await service.create("user-1", { listId: "list-1", title: "New" });

      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ sortOrder: 2 }));
    });

    it("použije sortOrder 0 pokud seznam nemá žádné úkoly", async () => {
      vi.mocked(repo.findMinSortOrder).mockResolvedValue(undefined);
      vi.mocked(repo.create).mockResolvedValue(makeTask());

      await service.create("user-1", { listId: "list-1", title: "First" });

      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ sortOrder: 0 }));
    });

    it("auto-compute reminderAt z dueDate při vytvoření", async () => {
      vi.mocked(repo.findMinSortOrder).mockResolvedValue(undefined);
      vi.mocked(repo.create).mockResolvedValue(makeTask());

      await service.create("user-1", { listId: "list-1", title: "New", dueDate: "2026-03-07" });

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ dueDate: "2026-03-07", reminderAt: "2026-03-07" }),
      );
    });

    it("auto-compute reminderAt den předem z dueDate s časem při vytvoření", async () => {
      vi.mocked(repo.findMinSortOrder).mockResolvedValue(undefined);
      vi.mocked(repo.create).mockResolvedValue(makeTask());

      await service.create("user-1", {
        listId: "list-1",
        title: "New",
        dueDate: "2026-03-07T14:00",
      });

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ dueDate: "2026-03-07T14:00", reminderAt: "2026-03-06" }),
      );
    });
  });

  describe("getByList", () => {
    it("vrátí všechny úkoly včetně budoucích (filtrování na klientu)", async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const futureDate = tomorrow.toISOString().slice(0, 10);

      vi.mocked(repo.findByList).mockResolvedValue([
        makeTask({ id: "today", dueDate: null }),
        makeTask({ id: "future", dueDate: futureDate, isCompleted: false }),
      ]);

      const result = await service.getByList("list-1", "user-1");
      expect(result).toHaveLength(2);
    });
  });

  describe("toggleCompleted", () => {
    // Completing on time: recurrence skips occurrences already in the past
    beforeEach(() => {
      vi.useFakeTimers({ now: new Date("2026-03-04T12:00:00Z"), toFake: ["Date"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("nastaví isCompleted na true a completedAt na now", async () => {
      const task = makeTask({ isCompleted: false });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ isCompleted: true }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          isCompleted: true,
          completedAt: expect.any(Date),
        }),
      );
    });

    it("nastaví isCompleted na false a completedAt na null", async () => {
      const task = makeTask({ isCompleted: true, completedAt: new Date() });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ isCompleted: false }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          isCompleted: false,
          completedAt: null,
        }),
      );
    });

    it("vyhodí chybu když úkol neexistuje", async () => {
      vi.mocked(repo.findById).mockResolvedValue(undefined);

      await expect(service.toggleCompleted("x", "user-1")).rejects.toThrow("Task not found");
    });

    it("opakující se úkol: reset + posun dueDate místo dokončení", async () => {
      const task = makeTask({
        isCompleted: false,
        dueDate: "2026-03-04",
        recurrence: "DAILY",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2026-03-05" }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          isCompleted: false,
          dueDate: "2026-03-05",
          completedAt: null,
        }),
      );
    });

    it("opakující se úkol: zachová čas v dueDate", async () => {
      const task = makeTask({
        isCompleted: false,
        dueDate: "2026-03-04T14:00",
        recurrence: "DAILY",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2026-03-05T14:00" }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          dueDate: "2026-03-05T14:00",
        }),
      );
    });

    it("opakující se úkol: un-toggle (isCompleted true → false) funguje normálně", async () => {
      const task = makeTask({
        isCompleted: true,
        completedAt: new Date(),
        recurrence: "DAILY",
        dueDate: "2026-03-05",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ isCompleted: false }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          isCompleted: false,
          completedAt: null,
        }),
      );
    });

    it("opakující se úkol bez dueDate: posune na další výskyt místo dokončení", async () => {
      const task = makeTask({
        isCompleted: false,
        dueDate: null,
        recurrence: "DAILY",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ isCompleted: false }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          isCompleted: false,
          completedAt: null,
          dueDate: expect.any(String),
        }),
      );
    });
  });

  describe("update", () => {
    it("opakování u prošlého termínu posune termín na nejbližší výskyt a zachová čas", async () => {
      vi.useFakeTimers({ now: new Date("2026-10-15T10:00:00Z") }); // Thursday
      try {
        vi.mocked(repo.findById).mockResolvedValue(
          makeTask({ dueDate: "2026-10-01T09:30", dueDateEnd: null }),
        );
        vi.mocked(repo.update).mockResolvedValue(makeTask());

        await service.update("task-1", "user-1", { recurrence: "WEEKLY:1" });

        expect(repo.update).toHaveBeenCalledWith(
          "task-1",
          "user-1",
          expect.objectContaining({ recurrence: "WEEKLY:1", dueDate: "2026-10-19T09:30" }),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("měsíční opakování k 31. si zapamatuje den, aby kratší měsíc termín neposunul natrvalo", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2027-01-31", dueDateEnd: null, recurrence: null }),
      );
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.update("task-1", "user-1", { recurrence: "MONTHLY", dueDate: "2027-01-31" });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ recurrence: "MONTHLY:1:31" }),
      );
    });

    it("přesun termínu opakovaného úkolu na běžný den zapamatovaný den zruší", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2027-01-31", dueDateEnd: null, recurrence: "MONTHLY:1:31" }),
      );
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.update("task-1", "user-1", { dueDate: "2027-02-10" });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ recurrence: "MONTHLY" }),
      );
    });

    it("úprava, která nemění den ani opakování, na opakování nesahá", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2027-02-28", dueDateEnd: null, recurrence: "MONTHLY:1:31" }),
      );
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.update("task-1", "user-1", { title: "Jiný název" });

      const updates = vi.mocked(repo.update).mock.calls[0][2];
      expect(updates).not.toHaveProperty("recurrence");
    });

    it("uloží reminderAt přímo jako string", async () => {
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.update("task-1", "user-1", {
        reminderAt: "2024-06-15",
      });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          reminderAt: "2024-06-15",
        }),
      );
    });

    it("nastaví reminderAt na null když je prázdný string", async () => {
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.update("task-1", "user-1", { reminderAt: "" });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ reminderAt: null }),
      );
    });

    it("auto-compute reminderAt při změně date-only dueDate", async () => {
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.update("task-1", "user-1", { dueDate: "2026-03-07" });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          dueDate: "2026-03-07",
          reminderAt: "2026-03-07",
        }),
      );
    });

    it("auto-compute reminderAt den předem při dueDate s časem", async () => {
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.update("task-1", "user-1", { dueDate: "2026-03-07T14:00" });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          dueDate: "2026-03-07T14:00",
          reminderAt: "2026-03-06",
        }),
      );
    });

    it("vymaže reminderAt když se odebere dueDate", async () => {
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.update("task-1", "user-1", { dueDate: null });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          dueDate: null,
          reminderAt: null,
        }),
      );
    });

    it("explicitní reminderAt přebíjí auto-compute", async () => {
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.update("task-1", "user-1", {
        dueDate: "2026-03-10",
        reminderAt: "2026-03-05",
      });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          dueDate: "2026-03-10",
          reminderAt: "2026-03-05",
        }),
      );
    });
  });

  describe("reorder", () => {
    it("předá všechna pořadí repozitáři s id uživatele", async () => {
      const items = [
        { id: "a", sortOrder: 0 },
        { id: "b", sortOrder: 1 },
      ];

      await service.reorder("user-1", items);

      expect(repo.updateSortOrders).toHaveBeenCalledWith("user-1", items);
    });
  });

  describe("delegované dotazy", () => {
    it("getByList deleguje na repo", async () => {
      await service.getByList("list-1", "user-1");
      expect(repo.findByList).toHaveBeenCalledWith("list-1", "user-1", undefined);
    });

    it("getByList předává pagination opts do repo", async () => {
      await service.getByList("list-1", "user-1", { limit: 50, offset: 10 });
      expect(repo.findByList).toHaveBeenCalledWith("list-1", "user-1", { limit: 50, offset: 10 });
    });

    it("getPlanned deleguje na repo", async () => {
      await service.getPlanned("user-1");
      expect(repo.findPlanned).toHaveBeenCalledWith("user-1", undefined);
    });

    it("getPlanned předává pagination opts do repo", async () => {
      await service.getPlanned("user-1", { limit: 100, offset: 20 });
      expect(repo.findPlanned).toHaveBeenCalledWith("user-1", { limit: 100, offset: 20 });
    });
  });

  describe("delete", () => {
    it("zavolá repo.delete se správnými argumenty", async () => {
      vi.mocked(repo.delete).mockResolvedValue(undefined);

      const result = await service.delete("task-1", "user-1");

      expect(repo.delete).toHaveBeenCalledWith("task-1", "user-1");
      expect(result).toBe(true);
    });

    describe("s Google Kalendářem", () => {
      const calls: string[] = [];
      const gcal = {
        pushTask: vi.fn<(userId: string, task: Task) => Promise<void>>(),
        deleteTaskEvent: vi.fn<(userId: string, taskId: string) => Promise<void>>(),
      };
      let serviceWithCalendar: TaskService;

      beforeEach(() => {
        calls.length = 0;
        gcal.pushTask.mockReset().mockResolvedValue(undefined);
        gcal.deleteTaskEvent.mockReset().mockImplementation(async (_u, id) => {
          calls.push(`event:${id}`);
        });
        vi.mocked(repo.delete).mockImplementation(async (id: string) => {
          calls.push(`task:${id}`);
        });
        vi.mocked(repo.deleteMany).mockImplementation(async (ids: string[]) => {
          calls.push(`tasks:${ids.join(",")}`);
        });
        serviceWithCalendar = new TaskService(repo, null, null, gcal);
      });

      it("bez volby událost v kalendáři nechá", async () => {
        await serviceWithCalendar.delete("task-1", "user-1");

        expect(gcal.deleteTaskEvent).not.toHaveBeenCalled();
        expect(calls).toEqual(["task:task-1"]);
      });

      it("s volbou smaže událost ještě před úkolem (dokud vazba existuje)", async () => {
        await serviceWithCalendar.delete("task-1", "user-1", { deleteFromCalendar: true });

        expect(calls).toEqual(["event:task-1", "task:task-1"]);
      });

      it("když smazání události selže, úkol se smaže stejně", async () => {
        gcal.deleteTaskEvent.mockRejectedValue(new Error("Google down"));
        vi.spyOn(console, "error").mockImplementation(() => {});

        await serviceWithCalendar.delete("task-1", "user-1", { deleteFromCalendar: true });

        expect(calls).toEqual(["task:task-1"]);
      });

      it("hromadné mazání s volbou smaže události všech úkolů", async () => {
        await serviceWithCalendar.deleteMany(["a", "b"], "user-1", { deleteFromCalendar: true });

        expect(calls).toEqual(["event:a", "event:b", "tasks:a,b"]);
      });

      it("hromadné mazání bez volby kalendář nechá", async () => {
        await serviceWithCalendar.deleteMany(["a", "b"], "user-1");

        expect(gcal.deleteTaskEvent).not.toHaveBeenCalled();
      });
    });
  });

  describe("TaskSharingService sync hooks", () => {
    let sharingService: TaskSharingService;
    let serviceWithSharing: TaskService;

    beforeEach(() => {
      sharingService = {
        syncSharedFields: vi.fn().mockResolvedValue(undefined),
        notifyOwnerAction: vi.fn().mockResolvedValue(undefined),
        shareTask: vi.fn(),
        unshareTask: vi.fn(),
        getShareInfo: vi.fn(),
        getShareSource: vi.fn(),
        evaluateCompletionRule: vi.fn().mockResolvedValue(undefined),
      } as unknown as TaskSharingService;

      serviceWithSharing = new TaskService(repo, null, null, undefined, sharingService);
    });

    it("update() se změnou dueDate → zavolá taskSharingService.syncSharedFields", async () => {
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2026-05-01" }));

      await serviceWithSharing.update("task-1", "user-1", { dueDate: "2026-05-01" });

      expect(sharingService.syncSharedFields).toHaveBeenCalledWith(
        "task-1",
        expect.objectContaining({ dueDate: "2026-05-01" }),
      );
    });

    it("update() se změnou title → zavolá syncSharedFields bez synced polí (žádné dueDate/dueDateEnd/recurrence)", async () => {
      vi.mocked(repo.update).mockResolvedValue(makeTask({ title: "new" }));

      await serviceWithSharing.update("task-1", "user-1", { title: "new" });

      expect(sharingService.syncSharedFields).toHaveBeenCalledWith(
        "task-1",
        expect.not.objectContaining({ dueDate: expect.anything() }),
      );
    });

    it("delete() → zavolá taskSharingService.notifyOwnerAction('deleted')", async () => {
      vi.mocked(repo.delete).mockResolvedValue(undefined);

      await serviceWithSharing.delete("task-1", "user-1");

      expect(sharingService.notifyOwnerAction).toHaveBeenCalledWith("task-1", "deleted");
    });

    it("toggleCompleted() (dokončení) → zavolá taskSharingService.notifyOwnerAction('completed')", async () => {
      const task = makeTask({ isCompleted: false });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ isCompleted: true }));

      await serviceWithSharing.toggleCompleted("task-1", "user-1");

      expect(sharingService.notifyOwnerAction).toHaveBeenCalledWith("task-1", "completed");
    });
  });

  describe("importTasks", () => {
    let listRepo: IListRepository;

    beforeEach(() => {
      listRepo = makeListRepo();
      service = new TaskService(repo, listRepo);

      // Default: user has one default list
      vi.mocked(listRepo.findByUser).mockResolvedValue([
        makeList({ id: "default-list", name: "Tasks", isDefault: true }),
      ]);
      vi.mocked(repo.findMinSortOrder).mockResolvedValue(undefined);
    });

    const importedValues = () => vi.mocked(repo.createMany).mock.calls[0][0];

    it("importuje do existujícího seznamu (case-insensitive match)", async () => {
      vi.mocked(listRepo.findByUser).mockResolvedValue([
        makeList({ id: "default-list", name: "Tasks", isDefault: true }),
        makeList({ id: "work-list", name: "Work", isDefault: false }),
      ]);

      const result = await service.importTasks("user-1", [
        { title: "Task 1", listName: "work" },
        { title: "Task 2", listName: "WORK" },
      ]);

      expect(result.importedCount).toBe(2);
      expect(result.createdLists).toEqual([]);
      expect(listRepo.create).not.toHaveBeenCalled();
      // Both tasks should be created with the Work list ID
      expect(importedValues().map((v) => v.listId)).toEqual(["work-list", "work-list"]);
    });

    it("vytvoří nový seznam když žádný neexistuje", async () => {
      vi.mocked(listRepo.findMaxSortOrder).mockResolvedValue(0);
      vi.mocked(listRepo.create).mockResolvedValue(
        makeList({ id: "new-list", name: "Shopping", isDefault: false }),
      );

      const result = await service.importTasks("user-1", [
        { title: "Buy milk", listName: "Shopping" },
      ]);

      expect(result.importedCount).toBe(1);
      expect(result.createdLists).toEqual(["Shopping"]);
      expect(listRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: "user-1", name: "Shopping", sortOrder: 1 }),
      );
      expect(importedValues()).toEqual([expect.objectContaining({ listId: "new-list" })]);
    });

    it("přeskočí úkoly s prázdným title", async () => {
      const result = await service.importTasks("user-1", [
        { title: "" },
        { title: "   " },
        { title: "Valid task" },
      ]);

      expect(result.importedCount).toBe(1);
      expect(importedValues()).toEqual([expect.objectContaining({ title: "Valid task" })]);
    });

    it("importuje dokončené úkoly se správným isCompleted", async () => {
      const result = await service.importTasks("user-1", [
        { title: "Done task", isCompleted: true },
      ]);

      expect(result.importedCount).toBe(1);
      // Completed already when inserted — no follow-up update
      expect(importedValues()).toEqual([
        expect.objectContaining({ isCompleted: true, completedAt: expect.any(Date) }),
      ]);
      expect(repo.update).not.toHaveBeenCalled();
    });

    it("vyhodí chybu když výchozí seznam neexistuje", async () => {
      vi.mocked(listRepo.findByUser).mockResolvedValue([
        makeList({ id: "list-1", name: "Custom", isDefault: false }),
      ]);

      await expect(service.importTasks("user-1", [{ title: "Test" }])).rejects.toThrow(
        "Default list not found",
      );
    });
  });

  describe("toggleCompleted — recurrence edge cases", () => {
    // Completing on time: recurrence skips occurrences already in the past
    beforeEach(() => {
      vi.useFakeTimers({ now: new Date("2026-03-04T12:00:00Z"), toFake: ["Date"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("WEEKLY recurrence → posune dueDate na správný další den", async () => {
      // 2026-03-04 is Wednesday (day 3), WEEKLY:1,3,5 = Mon,Wed,Fri
      // Next after Wed(3) should be Fri(5), i.e. +2 days = 2026-03-06
      const task = makeTask({
        isCompleted: false,
        dueDate: "2026-03-04",
        recurrence: "WEEKLY:1,3,5",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2026-03-06" }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          isCompleted: false,
          dueDate: "2026-03-06",
          completedAt: null,
        }),
      );
    });

    it("WEEKLY recurrence → přetočí na příští týden když je poslední den v týdnu", async () => {
      // 2026-03-06 is Friday (day 5), WEEKLY:1,3,5 = Mon,Wed,Fri
      // No day > 5, so wrap: 7 - 5 + 1(Mon) = 3 days → 2026-03-09 (Monday)
      const task = makeTask({
        isCompleted: false,
        dueDate: "2026-03-06",
        recurrence: "WEEKLY:1,3,5",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2026-03-09" }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          isCompleted: false,
          dueDate: "2026-03-09",
          completedAt: null,
        }),
      );
    });

    it("MONTHLY recurrence → posune dueDate o měsíc", async () => {
      const task = makeTask({
        isCompleted: false,
        dueDate: "2026-03-04",
        recurrence: "MONTHLY",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2026-04-04" }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          isCompleted: false,
          dueDate: "2026-04-04",
          completedAt: null,
        }),
      );
    });

    it("MONTHLY recurrence → zachová čas v dueDate", async () => {
      const task = makeTask({
        isCompleted: false,
        dueDate: "2026-03-04T10:30",
        recurrence: "MONTHLY",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2026-04-04T10:30" }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          dueDate: "2026-04-04T10:30",
        }),
      );
    });

    it("YEARLY recurrence → posune dueDate o rok", async () => {
      const task = makeTask({
        isCompleted: false,
        dueDate: "2026-03-04",
        recurrence: "YEARLY",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2027-03-04" }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          isCompleted: false,
          dueDate: "2027-03-04",
          completedAt: null,
        }),
      );
    });

    it("YEARLY recurrence → zachová čas v dueDate", async () => {
      const task = makeTask({
        isCompleted: false,
        dueDate: "2026-03-04T08:00",
        recurrence: "YEARLY",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2027-03-04T08:00" }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          dueDate: "2027-03-04T08:00",
        }),
      );
    });
  });

  describe("getContextTasks", () => {
    it("delegates to taskRepo.findContextTasks", async () => {
      const mockTasks = [makeTask({ id: "t1" })];
      vi.mocked(repo.findContextTasks).mockResolvedValue(mockTasks);

      const result = await service.getContextTasks("user-1", "phone", ["loc1"]);

      expect(repo.findContextTasks).toHaveBeenCalledWith("user-1", "phone", ["loc1"]);
      expect(result).toEqual(mockTasks);
    });
  });

  describe("convertToList", () => {
    let listRepo: IListRepository;
    let stepRepo: IStepRepository;

    beforeEach(() => {
      listRepo = makeListRepo();
      stepRepo = makeStepRepo();
      service = new TaskService(repo, listRepo, stepRepo);
    });

    it("converts task with steps into a new list", async () => {
      const task = makeTask({ id: "task-1", title: "My Task" });
      const steps = [
        makeStep({ id: "s1", taskId: "task-1", title: "Step A", sortOrder: 0 }),
        makeStep({ id: "s2", taskId: "task-1", title: "Step B", sortOrder: 1 }),
      ];
      const newList = makeList({ id: "new-list", name: "My Task", isDefault: false });

      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(stepRepo.findByTask).mockResolvedValue(steps);
      vi.mocked(listRepo.findMaxSortOrder).mockResolvedValue(2);
      vi.mocked(listRepo.create).mockResolvedValue(newList);

      const result = await service.convertToList("task-1", "user-1");

      expect(repo.findById).toHaveBeenCalledWith("task-1", "user-1");
      expect(stepRepo.findByTask).toHaveBeenCalledWith("task-1");
      expect(listRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: "user-1", name: "My Task", sortOrder: 3 }),
      );
      // Steps become tasks and the original is deleted in one repository call (transaction)
      expect(repo.replaceWithTasks).toHaveBeenCalledTimes(1);
      expect(repo.replaceWithTasks).toHaveBeenCalledWith("task-1", "user-1", [
        expect.objectContaining({ listId: "new-list", title: "Step A", sortOrder: 0 }),
        expect.objectContaining({ listId: "new-list", title: "Step B", sortOrder: 1 }),
      ]);
      expect(repo.create).not.toHaveBeenCalled();
      expect(repo.delete).not.toHaveBeenCalled();
      expect(result).toEqual(newList);
    });

    it("throws if task not found", async () => {
      vi.mocked(repo.findById).mockResolvedValue(undefined);

      await expect(service.convertToList("nonexistent", "user-1")).rejects.toThrow(
        "Task not found",
      );
    });
  });

  describe("setDependency", () => {
    it("sets blockedByTaskId on task", async () => {
      vi.mocked(repo.findById).mockResolvedValue(makeTask({ id: "task-a", blockedByTaskId: null }));
      vi.mocked(repo.update).mockResolvedValue(
        makeTask({ id: "task-a", blockedByTaskId: "task-b" }),
      );

      await service.setDependency("task-a", "user-1", "task-b");

      expect(repo.update).toHaveBeenCalledWith("task-a", "user-1", { blockedByTaskId: "task-b" });
    });

    it("removes dependency when blockedByTaskId is null", async () => {
      vi.mocked(repo.update).mockResolvedValue(makeTask({ id: "task-a", blockedByTaskId: null }));

      await service.setDependency("task-a", "user-1", null);

      expect(repo.update).toHaveBeenCalledWith("task-a", "user-1", { blockedByTaskId: null });
    });

    it("throws on circular dependency (A → B → A)", async () => {
      vi.mocked(repo.findById)
        .mockResolvedValueOnce(makeTask({ id: "task-a" }))
        .mockResolvedValueOnce(makeTask({ id: "task-b", blockedByTaskId: "task-a" }));

      await expect(service.setDependency("task-a", "user-1", "task-b")).rejects.toThrow(
        "Circular dependency",
      );
    });

    it("throws when task not found", async () => {
      vi.mocked(repo.findById).mockResolvedValue(undefined);

      await expect(service.setDependency("x", "user-1", "task-b")).rejects.toThrow(
        "Task not found",
      );
    });

    it("allows A → B when B has no dependency", async () => {
      vi.mocked(repo.findById)
        .mockResolvedValueOnce(makeTask({ id: "task-a" }))
        .mockResolvedValueOnce(makeTask({ id: "task-b", blockedByTaskId: null }));
      vi.mocked(repo.update).mockResolvedValue(
        makeTask({ id: "task-a", blockedByTaskId: "task-b" }),
      );

      await service.setDependency("task-a", "user-1", "task-b");

      expect(repo.update).toHaveBeenCalledWith("task-a", "user-1", { blockedByTaskId: "task-b" });
    });
  });

  describe("deleteMany", () => {
    it("smaže více úkolů najednou", async () => {
      vi.mocked(repo.deleteMany).mockResolvedValue(undefined);

      const result = await service.deleteMany(["task-1", "task-2"], "user-1");

      expect(result).toBe(true);
      expect(repo.deleteMany).toHaveBeenCalledWith(["task-1", "task-2"], "user-1");
    });
  });

  describe("updateMany", () => {
    it("aktualizuje listId pro více úkolů", async () => {
      vi.mocked(repo.updateMany).mockResolvedValue(undefined);

      const result = await service.updateMany(["task-1", "task-2"], "user-1", { listId: "list-2" });

      expect(result).toBe(true);
      expect(repo.updateMany).toHaveBeenCalledWith(
        ["task-1", "task-2"],
        "user-1",
        expect.objectContaining({ listId: "list-2" }),
      );
    });

    it("nastaví reminderAt při změně dueDate", async () => {
      vi.mocked(repo.updateMany).mockResolvedValue(undefined);

      await service.updateMany(["task-1"], "user-1", { dueDate: "2026-03-20" });

      expect(repo.updateMany).toHaveBeenCalledWith(
        ["task-1"],
        "user-1",
        expect.objectContaining({
          dueDate: "2026-03-20",
          reminderAt: expect.any(String),
        }),
      );
    });
  });

  describe("dueDateEnd", () => {
    // Completing on time: recurrence skips occurrences already in the past
    beforeEach(() => {
      vi.useFakeTimers({ now: new Date("2026-03-04T12:00:00Z"), toFake: ["Date"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("create passes dueDateEnd through", async () => {
      vi.mocked(repo.findMinSortOrder).mockResolvedValue(undefined);
      vi.mocked(repo.create).mockResolvedValue(makeTask());

      await service.create("user-1", {
        listId: "list-1",
        title: "Multi-day",
        dueDate: "2026-03-21",
        dueDateEnd: "2026-03-23",
      });

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ dueDateEnd: "2026-03-23" }),
      );
    });

    it("update passes dueDateEnd through", async () => {
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.update("task-1", "user-1", { dueDateEnd: "2026-03-23" });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ dueDateEnd: "2026-03-23" }),
      );
    });

    it("clearing dueDate also clears dueDateEnd", async () => {
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.update("task-1", "user-1", { dueDate: null });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ dueDateEnd: null }),
      );
    });

    it("recurring task completion preserves range duration", async () => {
      const task = makeTask({
        isCompleted: false,
        dueDate: "2026-03-21",
        dueDateEnd: "2026-03-23",
        recurrence: "WEEKLY:6",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2026-03-28" }));

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          dueDate: "2026-03-28",
          dueDateEnd: "2026-03-30",
        }),
      );
    });

    it("recurring task completion with no dueDateEnd doesn't add one", async () => {
      const task = makeTask({
        isCompleted: false,
        dueDate: "2026-03-21",
        dueDateEnd: null,
        recurrence: "WEEKLY:6",
      });
      vi.mocked(repo.findById).mockResolvedValue(task);
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2026-03-28" }));

      await service.toggleCompleted("task-1", "user-1");

      const updateCall = vi.mocked(repo.update).mock.calls[0];
      const updateData = updateCall[2];
      expect(updateData).not.toHaveProperty("dueDateEnd");
    });
  });

  describe("opakování – zpoždění a zmeškané výskyty", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("splnění se zpožděním přes týden přeskočí prošlé výskyty", async () => {
      vi.useFakeTimers({ now: new Date("2026-10-30T10:00:00Z"), toFake: ["Date"] }); // Friday
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-10-15T09:00", recurrence: "WEEKLY:4" }),
      );
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ isCompleted: false, dueDate: "2026-11-05T09:00" }),
      );
    });

    it("dnešek počítá v časovém pásmu uživatele", async () => {
      // 05:00 UTC on the 16th is still the 15th in Los Angeles
      vi.useFakeTimers({ now: new Date("2026-10-16T05:00:00Z"), toFake: ["Date"] });
      const userRepo = { getTimeZone: vi.fn().mockResolvedValue("America/Los_Angeles") };
      const zoned = new TaskService(repo, null, null, undefined, undefined, undefined, userRepo);
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-10-14", recurrence: "DAILY" }),
      );
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await zoned.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ dueDate: "2026-10-16" }),
      );
    });

    it("zmeškaný výskyt přeřadí na další termín, když to úkol má nastavené", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({
          dueDate: "2026-10-15T09:00",
          recurrence: "WEEKLY:4",
          skipMissedRecurrence: true,
        }),
      );
      vi.mocked(repo.update).mockResolvedValue(makeTask({ dueDate: "2026-10-22T09:00" }));

      const moved = await service.skipMissedOccurrence("task-1", "user-1", "2026-10-16");

      expect(moved).not.toBeNull();
      expect(repo.update).toHaveBeenCalledWith("task-1", "user-1", {
        dueDate: "2026-10-22T09:00",
        reminderAt: "2026-10-21",
      });
    });

    it("zmeškaný výskyt může přeřadit i na dnešek", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-10-12", recurrence: "WEEKLY:1,4", skipMissedRecurrence: true }),
      );
      vi.mocked(repo.update).mockResolvedValue(makeTask());

      await service.skipMissedOccurrence("task-1", "user-1", "2026-10-15");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ dueDate: "2026-10-15" }),
      );
    });

    it("bez nastavení, s dnešním termínem nebo bez opakování nic nepřeřadí", async () => {
      for (const task of [
        makeTask({ dueDate: "2026-10-15", recurrence: "WEEKLY:4", skipMissedRecurrence: false }),
        makeTask({ dueDate: "2026-10-16", recurrence: "WEEKLY:4", skipMissedRecurrence: true }),
        makeTask({ dueDate: "2026-10-15", recurrence: null, skipMissedRecurrence: true }),
        makeTask({
          dueDate: "2026-10-15",
          recurrence: "WEEKLY:4",
          skipMissedRecurrence: true,
          isCompleted: true,
        }),
      ]) {
        vi.mocked(repo.findById).mockResolvedValue(task);
        expect(await service.skipMissedOccurrence("task-1", "user-1", "2026-10-16")).toBeNull();
      }
      expect(repo.update).not.toHaveBeenCalled();
    });
  });

  describe("setManyCompleted", () => {
    it("označí více úkolů jako dokončené", async () => {
      vi.mocked(repo.updateMany).mockResolvedValue(undefined);

      const result = await service.setManyCompleted(["task-1", "task-2"], "user-1", true);

      expect(result).toBe(true);
      expect(repo.updateMany).toHaveBeenCalledWith(
        ["task-1", "task-2"],
        "user-1",
        expect.objectContaining({
          isCompleted: true,
          completedAt: expect.any(Date),
        }),
      );
    });

    it("označí více úkolů jako nedokončené", async () => {
      vi.mocked(repo.updateMany).mockResolvedValue(undefined);
      vi.mocked(repo.findByIds).mockResolvedValue([
        makeTask({ isCompleted: true, completedAt: new Date("2026-01-01") }),
      ]);

      await service.setManyCompleted(["task-1"], "user-1", false);

      expect(repo.updateMany).toHaveBeenCalledWith(
        ["task-1"],
        "user-1",
        expect.objectContaining({
          isCompleted: false,
          completedAt: null,
        }),
      );
    });
  });

  describe("clone", () => {
    let taskRepo: TaskRepo;
    let stepRepo: IStepRepository;

    beforeEach(() => {
      taskRepo = makeRepo();
      stepRepo = makeStepRepo();
      service = new TaskService(taskRepo, null, stepRepo);
    });

    it("creates a copy of task without date fields", async () => {
      const original = makeTask({
        id: "original-1",
        title: "Buy groceries",
        notes: "Weekly shopping",
        listId: "list-1",
        dueDate: "2026-03-25T10:00",
        dueDateEnd: "2026-03-25T11:00",
        reminderAt: "2026-03-25",
        recurrence: "WEEKLY",
        locationId: "loc-1",
        locationRadius: 500,
        deviceContext: "phone",
        isCompleted: true,
        completedAt: new Date(),
        forceCalendarSync: true,
      });
      vi.mocked(taskRepo.findById).mockResolvedValue(original);
      vi.mocked(stepRepo.findByTask).mockResolvedValue([]);
      vi.mocked(taskRepo.findMinSortOrder).mockResolvedValue(5);
      vi.mocked(taskRepo.createWithStepsAndTags).mockImplementation(async (data) => ({
        ...makeTask({}),
        ...data,
        id: data.id ?? "new-id",
        createdAt: new Date(),
        updatedAt: new Date(),
      }));

      const cloned = await service.clone("original-1", "user-1");

      expect(taskRepo.createWithStepsAndTags).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: "user-1",
          listId: "list-1",
          title: "Buy groceries",
          notes: "Weekly shopping",
          locationId: "loc-1",
          locationRadius: 500,
          deviceContext: "phone",
          dueDate: null,
          dueDateEnd: null,
          reminderAt: null,
          sortOrder: 4,
        }),
        [],
        [],
      );
      expect(cloned.dueDate).toBeNull();
      expect(cloned.isCompleted).toBe(false);
      expect(cloned.forceCalendarSync).toBe(false);
      expect(cloned.recurrence).toBeNull();
    });

    it("copies steps with isCompleted=false", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask({ id: "t1" }));
      vi.mocked(taskRepo.findMinSortOrder).mockResolvedValue(0);
      vi.mocked(taskRepo.createWithStepsAndTags).mockImplementation(async (data) => ({
        ...makeTask({}),
        ...data,
        id: data.id ?? "new-id",
        createdAt: new Date(),
        updatedAt: new Date(),
      }));
      vi.mocked(stepRepo.findByTask).mockResolvedValue([
        {
          id: "s1",
          taskId: "t1",
          title: "Step A",
          isCompleted: true,
          sortOrder: 0,
          createdAt: new Date(),
        },
        {
          id: "s2",
          taskId: "t1",
          title: "Step B",
          isCompleted: false,
          sortOrder: 1,
          createdAt: new Date(),
        },
      ]);

      await service.clone("t1", "user-1");

      // Only title and order are copied — the copy's steps start unchecked
      expect(taskRepo.createWithStepsAndTags).toHaveBeenCalledWith(
        expect.anything(),
        [
          { title: "Step A", sortOrder: 0 },
          { title: "Step B", sortOrder: 1 },
        ],
        [],
      );
      expect(stepRepo.create).not.toHaveBeenCalled();
    });

    it("throws when task not found", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(undefined);
      await expect(service.clone("nope", "user-1")).rejects.toThrow("Task not found");
    });

    it("copies tags from original task", async () => {
      const tagRepo: ITagRepository = {
        findByUser: vi.fn(),
        findByTask: vi.fn().mockResolvedValue([
          {
            id: "tag-1",
            userId: "user-1",
            name: "Urgent",
            color: "red",
            deviceContext: null,
            locationId: null,
            locationRadius: null,
          },
          {
            id: "tag-2",
            userId: "user-1",
            name: "Home",
            color: "blue",
            deviceContext: null,
            locationId: null,
            locationRadius: null,
          },
        ]),
        findByTaskIds: vi.fn(),
        findById: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        addToTask: vi.fn(),
        removeFromTask: vi.fn(),
        countTasksByTag: vi.fn(),
        countTasksByTags: vi.fn(),
      };
      const serviceWithTags = new TaskService(
        taskRepo,
        null,
        stepRepo,
        undefined,
        undefined,
        tagRepo,
      );

      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask({ id: "t1" }));
      vi.mocked(taskRepo.findMinSortOrder).mockResolvedValue(0);
      vi.mocked(taskRepo.createWithStepsAndTags).mockImplementation(async (data) => ({
        ...makeTask({}),
        ...data,
        id: "cloned-id",
        createdAt: new Date(),
        updatedAt: new Date(),
      }));
      vi.mocked(stepRepo.findByTask).mockResolvedValue([]);

      await serviceWithTags.clone("t1", "user-1");

      expect(tagRepo.findByTask).toHaveBeenCalledWith("t1");
      expect(taskRepo.createWithStepsAndTags).toHaveBeenCalledWith(
        expect.anything(),
        [],
        ["tag-1", "tag-2"],
      );
      expect(tagRepo.addToTask).not.toHaveBeenCalled();
    });
  });

  describe("oprávnění k odkazovaným záznamům", () => {
    let listRepo: IListRepository;
    let locationRepo: Pick<ILocationRepository, "findById">;

    beforeEach(() => {
      listRepo = makeListRepo({
        findById: vi
          .fn()
          .mockImplementation(async (id: string) =>
            id === "foreign-list" ? undefined : makeList({ id }),
          ),
      });
      locationRepo = {
        findById: vi.fn().mockImplementation(async (id: string) =>
          id === "foreign-loc"
            ? undefined
            : {
                id,
                userId: "user-1",
                name: "Doma",
                latitude: 0,
                longitude: 0,
                radius: 1,
                address: null,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
        ),
      };
      service = new TaskService(
        repo,
        listRepo,
        null,
        undefined,
        undefined,
        undefined,
        undefined,
        locationRepo,
      );
      vi.mocked(repo.create).mockImplementation(async (values) => makeTask(values));
      vi.mocked(repo.update).mockImplementation(async (id, _u, data) => makeTask({ id, ...data }));
    });

    it("create odmítne cizí seznam", async () => {
      await expect(
        service.create("user-1", { listId: "foreign-list", title: "x" }),
      ).rejects.toMatchObject({
        name: "DomainError",
        code: "NOT_FOUND",
        message: "List not found",
        params: { entity: "list" },
      });
      expect(listRepo.findById).toHaveBeenCalledWith("foreign-list", "user-1");
      expect(repo.create).not.toHaveBeenCalled();
    });

    it("create odmítne cizí místo", async () => {
      await expect(
        service.create("user-1", { listId: "list-1", title: "x", locationId: "foreign-loc" }),
      ).rejects.toThrow("Location not found");
      expect(repo.create).not.toHaveBeenCalled();
    });

    it("create s vlastním seznamem a místem projde", async () => {
      await service.create("user-1", { listId: "list-1", title: "x", locationId: "loc-1" });
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ listId: "list-1", locationId: "loc-1" }),
      );
    });

    it("update odmítne cizí seznam i místo", async () => {
      await expect(service.update("task-1", "user-1", { listId: "foreign-list" })).rejects.toThrow(
        "List not found",
      );
      await expect(
        service.update("task-1", "user-1", { locationId: "foreign-loc" }),
      ).rejects.toThrow("Location not found");
      expect(repo.update).not.toHaveBeenCalled();
    });

    it("updateMany odmítne cizí seznam", async () => {
      await expect(
        service.updateMany(["a", "b"], "user-1", { listId: "foreign-list" }),
      ).rejects.toThrow("List not found");
      expect(repo.updateMany).not.toHaveBeenCalled();
    });

    it("update uloží pravidlo dokončení sdíleného úkolu", async () => {
      await service.update("task-1", "user-1", {
        shareCompletionMode: "all",
        shareCompletionAction: "move",
        shareCompletionListId: "list-2",
      });

      expect(listRepo.findById).toHaveBeenCalledWith("list-2", "user-1");
      expect(repo.update).toHaveBeenCalledWith("task-1", "user-1", {
        shareCompletionMode: "all",
        shareCompletionAction: "move",
        shareCompletionListId: "list-2",
      });
    });

    it("update umí pravidlo dokončení zrušit", async () => {
      await service.update("task-1", "user-1", {
        shareCompletionMode: null,
        shareCompletionAction: null,
        shareCompletionListId: null,
      });

      expect(repo.update).toHaveBeenCalledWith("task-1", "user-1", {
        shareCompletionMode: null,
        shareCompletionAction: null,
        shareCompletionListId: null,
      });
    });

    it("update odmítne cizí seznam v pravidle dokončení", async () => {
      await expect(
        service.update("task-1", "user-1", { shareCompletionListId: "foreign-list" }),
      ).rejects.toThrow("List not found");
      expect(repo.update).not.toHaveBeenCalled();
    });
  });

  describe("update – neexistující úkol a závislosti", () => {
    beforeEach(() => {
      vi.mocked(repo.update).mockImplementation(async (id, _u, data) => makeTask({ id, ...data }));
    });

    it("neznámé id vyhodí Task not found", async () => {
      vi.mocked(repo.findById).mockResolvedValue(undefined);

      await expect(service.update("nope", "user-1", { title: "x" })).rejects.toThrow(
        "Task not found",
      );
      expect(repo.update).not.toHaveBeenCalled();
    });

    it("odmítne kruhovou závislost (A čeká na B, B čeká na A)", async () => {
      vi.mocked(repo.findById).mockImplementation(async (id: string) =>
        id === "b" ? makeTask({ id: "b", blockedByTaskId: "a" }) : makeTask({ id }),
      );

      await expect(service.update("a", "user-1", { blockedByTaskId: "b" })).rejects.toThrow(
        "Circular dependency",
      );
      expect(repo.update).not.toHaveBeenCalled();
    });

    it("odmítne závislost úkolu na sobě samém", async () => {
      await expect(service.update("a", "user-1", { blockedByTaskId: "a" })).rejects.toMatchObject({
        code: "VALIDATION",
        reason: "CIRCULAR_DEPENDENCY",
      });
    });

    it("odmítne závislost na cizím nebo neexistujícím úkolu", async () => {
      vi.mocked(repo.findById).mockImplementation(async (id: string) =>
        id === "foreign" ? undefined : makeTask({ id }),
      );

      await expect(service.update("a", "user-1", { blockedByTaskId: "foreign" })).rejects.toThrow(
        "Blocking task not found",
      );
      expect(repo.update).not.toHaveBeenCalled();
    });

    it("platnou závislost uloží a umí ji zrušit", async () => {
      await service.update("a", "user-1", { blockedByTaskId: "b" });
      expect(repo.update).toHaveBeenCalledWith("a", "user-1", { blockedByTaskId: "b" });

      await service.update("a", "user-1", { blockedByTaskId: null });
      expect(repo.update).toHaveBeenLastCalledWith("a", "user-1", { blockedByTaskId: null });
    });
  });

  describe("rozsah termínu – konec nesmí být před začátkem", () => {
    beforeEach(() => {
      vi.mocked(repo.update).mockImplementation(async (id, _u, data) => makeTask({ id, ...data }));
    });

    it("posun začátku za konec posune i konec (celé dny)", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-12-20", dueDateEnd: "2026-12-22" }),
      );

      await service.update("task-1", "user-1", { dueDate: "2026-12-28" });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ dueDate: "2026-12-28", dueDateEnd: "2026-12-30" }),
      );
    });

    it("posun času začátku za konec zachová délku v minutách", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-12-23T09:00", dueDateEnd: "2026-12-23T10:30" }),
      );

      await service.update("task-1", "user-1", { dueDate: "2026-12-23T23:00" });

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          dueDate: "2026-12-23T23:00",
          dueDateEnd: "2026-12-24T00:30",
        }),
      );
    });

    it("posun začátku, který zůstane před koncem, konec nemění", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-12-20", dueDateEnd: "2026-12-25" }),
      );

      await service.update("task-1", "user-1", { dueDate: "2026-12-22" });

      const data = vi.mocked(repo.update).mock.calls[0][2];
      expect(data).not.toHaveProperty("dueDateEnd");
    });

    it("výslovně zadaný konec před začátkem odmítne", async () => {
      vi.mocked(repo.findById).mockResolvedValue(makeTask({ dueDate: "2026-12-20" }));

      await expect(
        service.update("task-1", "user-1", { dueDateEnd: "2026-12-19" }),
      ).rejects.toMatchObject({ code: "VALIDATION", reason: "DUE_DATE_END_BEFORE_START" });
      await expect(
        service.update("task-1", "user-1", { dueDate: "2026-12-25", dueDateEnd: "2026-12-24" }),
      ).rejects.toThrow("Due date end is before its start");
      expect(repo.update).not.toHaveBeenCalled();
    });

    it("konec bez času ve stejný den jako začátek s časem je platný", async () => {
      vi.mocked(repo.findById).mockResolvedValue(makeTask({ dueDate: "2026-12-20T15:00" }));

      await service.update("task-1", "user-1", { dueDateEnd: "2026-12-20" });

      expect(repo.update).toHaveBeenCalledWith("task-1", "user-1", { dueDateEnd: "2026-12-20" });
    });
  });

  describe("dokončení opakovaného úkolu – další výskyt", () => {
    let stepRepo: IStepRepository;
    let sharing: TaskSharingService;

    beforeEach(() => {
      vi.useFakeTimers({ now: new Date("2026-12-23T10:00:00Z"), toFake: ["Date"] });
      stepRepo = makeStepRepo();
      sharing = {
        syncSharedFields: vi.fn().mockResolvedValue(undefined),
        notifyOwnerAction: vi.fn().mockResolvedValue(undefined),
        evaluateCompletionRule: vi.fn().mockResolvedValue(undefined),
      } as unknown as TaskSharingService;
      service = new TaskService(repo, makeListRepo(), stepRepo, undefined, sharing);
      vi.mocked(repo.update).mockImplementation(async (id, _u, data) => makeTask({ id, ...data }));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("rozsah v rámci jednoho dne se posune celý (konec nezůstane na starém dni)", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({
          dueDate: "2026-12-23T09:00",
          dueDateEnd: "2026-12-23T10:00",
          recurrence: "DAILY",
        }),
      );

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          dueDate: "2026-12-24T09:00",
          dueDateEnd: "2026-12-24T10:00",
        }),
      );
    });

    it("zmeškaný výskyt posune i konec rozsahu v rámci jednoho dne", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({
          dueDate: "2026-12-20T09:00",
          dueDateEnd: "2026-12-20T10:00",
          recurrence: "DAILY",
          skipMissedRecurrence: true,
        }),
      );

      await service.skipMissedOccurrence("task-1", "user-1", "2026-12-23");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          dueDate: "2026-12-23T09:00",
          dueDateEnd: "2026-12-23T10:00",
        }),
      );
    });

    it("odškrtne kroky pro další výskyt", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-12-23", recurrence: "DAILY" }),
      );
      vi.mocked(stepRepo.findByTask).mockResolvedValue([
        makeStep({ id: "s1", isCompleted: true }),
        makeStep({ id: "s2", isCompleted: false }),
        makeStep({ id: "s3", isCompleted: true }),
      ]);

      await service.toggleCompleted("task-1", "user-1");

      expect(stepRepo.update).toHaveBeenCalledTimes(2);
      expect(stepRepo.update).toHaveBeenCalledWith("s1", { isCompleted: false });
      expect(stepRepo.update).toHaveBeenCalledWith("s3", { isCompleted: false });
    });

    it("zachová ručně nastavené připomenutí ve stejném odstupu od termínu", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-12-23", reminderAt: "2026-12-20", recurrence: "WEEKLY:3" }),
      );

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ dueDate: "2026-12-30", reminderAt: "2026-12-27" }),
      );
    });

    it("zmeškaný výskyt zachová odstup připomenutí", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({
          dueDate: "2026-12-16",
          reminderAt: "2026-12-14",
          recurrence: "WEEKLY:3",
          skipMissedRecurrence: true,
        }),
      );

      await service.skipMissedOccurrence("task-1", "user-1", "2026-12-23");

      expect(repo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ dueDate: "2026-12-23", reminderAt: "2026-12-21" }),
      );
    });

    it("posun termínu sesynchronizuje sdílenou kopii", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-12-23", recurrence: "DAILY" }),
      );

      await service.toggleCompleted("task-1", "user-1");

      expect(sharing.syncSharedFields).toHaveBeenCalledWith(
        "task-1",
        expect.objectContaining({ dueDate: "2026-12-24" }),
      );
    });

    it("přeřazení zmeškaného výskytu sesynchronizuje sdílenou kopii", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-12-20", recurrence: "DAILY", skipMissedRecurrence: true }),
      );

      await service.skipMissedOccurrence("task-1", "user-1", "2026-12-23");

      expect(sharing.syncSharedFields).toHaveBeenCalledWith(
        "task-1",
        expect.objectContaining({ dueDate: "2026-12-23" }),
      );
    });

    it("uvolní úkoly, které na opakovaný úkol čekaly", async () => {
      vi.mocked(repo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-12-23", recurrence: "DAILY" }),
      );
      vi.mocked(repo.findDependentTaskIds).mockResolvedValue(["dep-1", "dep-2"]);

      await service.toggleCompleted("task-1", "user-1");

      expect(repo.findDependentTaskIds).toHaveBeenCalledWith("task-1");
      expect(repo.updateMany).toHaveBeenCalledWith(["dep-1", "dep-2"], "user-1", {
        blockedByTaskId: null,
      });
    });
  });

  describe("hromadné operace jdou stejnou cestou jako jednotlivé", () => {
    const gcal = {
      pushTask: vi.fn<(userId: string, task: Task) => Promise<void>>(),
      deleteTaskEvent: vi.fn<(userId: string, taskId: string) => Promise<void>>(),
    };
    let sharing: TaskSharingService;
    let calls: string[];

    beforeEach(() => {
      vi.useFakeTimers({ now: new Date("2026-12-23T10:00:00Z"), toFake: ["Date"] });
      calls = [];
      gcal.pushTask.mockReset().mockResolvedValue(undefined);
      gcal.deleteTaskEvent.mockReset().mockImplementation(async (_u, id) => {
        calls.push(`event:${id}`);
      });
      sharing = {
        syncSharedFields: vi.fn().mockResolvedValue(undefined),
        notifyOwnerAction: vi.fn().mockImplementation(async (id: string, action: string) => {
          calls.push(`notify:${action}:${id}`);
        }),
        evaluateCompletionRule: vi.fn().mockResolvedValue(undefined),
      } as unknown as TaskSharingService;
      service = new TaskService(repo, makeListRepo(), makeStepRepo(), gcal, sharing);
      vi.mocked(repo.update).mockImplementation(async (id, _u, data) => makeTask({ id, ...data }));
      vi.mocked(repo.delete).mockImplementation(async (id: string) => {
        calls.push(`task:${id}`);
      });
      vi.mocked(repo.deleteMany).mockImplementation(async (ids: string[]) => {
        calls.push(`tasks:${ids.join(",")}`);
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("hromadné dokončení opakovaný úkol posune na další výskyt, neukončí ho", async () => {
      vi.mocked(repo.findByIds).mockResolvedValue([
        makeTask({ id: "plain", dueDate: "2026-12-23" }),
        makeTask({ id: "rec", dueDate: "2026-12-23", recurrence: "DAILY" }),
      ]);

      await service.setManyCompleted(["plain", "rec"], "user-1", true);

      expect(repo.updateMany).toHaveBeenCalledWith(["plain"], "user-1", {
        isCompleted: true,
        completedAt: expect.any(Date),
      });
      expect(repo.update).toHaveBeenCalledWith(
        "rec",
        "user-1",
        expect.objectContaining({ isCompleted: false, dueDate: "2026-12-24" }),
      );
    });

    it("hromadné dokončení spustí kalendář i sdílení pro každý úkol", async () => {
      vi.mocked(repo.findByIds).mockResolvedValue([
        makeTask({ id: "a", dueDate: "2026-12-23" }),
        makeTask({ id: "b" }),
      ]);

      await service.setManyCompleted(["a", "b"], "user-1", true);

      await vi.waitFor(() => {
        expect(sharing.evaluateCompletionRule).toHaveBeenCalledWith("b", "user-1");
      });
      expect(sharing.notifyOwnerAction).toHaveBeenCalledWith("a", "completed");
      expect(sharing.notifyOwnerAction).toHaveBeenCalledWith("b", "completed");
      expect(sharing.evaluateCompletionRule).toHaveBeenCalledWith("a", "user-1");
      expect(gcal.pushTask).toHaveBeenCalledTimes(1);
      expect(gcal.pushTask).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({ id: "a", isCompleted: true }),
      );
    });

    it("hromadné dokončení přeskočí už dokončené a cizí úkoly", async () => {
      vi.mocked(repo.findByIds).mockResolvedValue([
        makeTask({ id: "done", isCompleted: true, completedAt: new Date("2026-01-01") }),
      ]);

      await service.setManyCompleted(["done", "foreign"], "user-1", true);

      expect(repo.findByIds).toHaveBeenCalledWith(["done", "foreign"], "user-1");
      expect(repo.updateMany).not.toHaveBeenCalled();
      expect(repo.update).not.toHaveBeenCalled();
    });

    it("hromadné smazání termínu ho opravdu smaže, včetně konce a připomenutí", async () => {
      vi.mocked(repo.findByIds).mockResolvedValue([
        makeTask({ id: "a", dueDate: "2026-12-23", dueDateEnd: "2026-12-25" }),
        makeTask({ id: "b", dueDate: "2026-12-23", dueDateEnd: "2026-12-25" }),
      ]);

      await service.updateMany(["a", "b"], "user-1", { dueDate: null });

      expect(repo.updateMany).toHaveBeenCalledTimes(1);
      expect(repo.updateMany).toHaveBeenCalledWith(["a", "b"], "user-1", {
        dueDate: null,
        reminderAt: null,
        dueDateEnd: null,
      });
      await vi.waitFor(() => {
        expect(gcal.deleteTaskEvent).toHaveBeenCalledWith("user-1", "b");
      });
      expect(gcal.deleteTaskEvent).toHaveBeenCalledWith("user-1", "a");
    });

    it("hromadná změna termínu pošle úkoly do kalendáře a sesynchronizuje sdílené kopie", async () => {
      vi.mocked(repo.findByIds).mockResolvedValue([makeTask({ id: "a" }), makeTask({ id: "b" })]);

      await service.updateMany(["a", "b"], "user-1", { dueDate: "2026-12-24" });

      await vi.waitFor(() => {
        expect(sharing.syncSharedFields).toHaveBeenCalledTimes(2);
      });
      expect(sharing.syncSharedFields).toHaveBeenCalledWith(
        "a",
        expect.objectContaining({ dueDate: "2026-12-24" }),
      );
      expect(gcal.pushTask).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({ id: "b", dueDate: "2026-12-24" }),
      );
    });

    it("hromadná změna termínu posune konec jen tam, kde by skončil před začátkem", async () => {
      vi.mocked(repo.findByIds).mockResolvedValue([
        makeTask({ id: "a" }),
        makeTask({ id: "b", dueDate: "2026-12-20", dueDateEnd: "2026-12-21" }),
      ]);

      await service.updateMany(["a", "b"], "user-1", { dueDate: "2026-12-24" });

      expect(repo.updateMany).toHaveBeenCalledWith(["a"], "user-1", {
        dueDate: "2026-12-24",
        reminderAt: "2026-12-24",
      });
      expect(repo.updateMany).toHaveBeenCalledWith(["b"], "user-1", {
        dueDate: "2026-12-24",
        reminderAt: "2026-12-24",
        dueDateEnd: "2026-12-25",
      });
    });

    it("hromadné smazání oznámí smazání sdíleným kopiím ještě před smazáním", async () => {
      await service.deleteMany(["a", "b"], "user-1");

      expect(calls).toEqual(["notify:deleted:a", "notify:deleted:b", "tasks:a,b"]);
    });

    it("hromadné smazání nesahá na kalendář ani sdílení cizích úkolů", async () => {
      vi.mocked(repo.findByIds).mockResolvedValue([makeTask({ id: "mine" })]);

      await service.deleteMany(["mine", "foreign"], "user-1", { deleteFromCalendar: true });

      expect(calls).toEqual(["event:mine", "notify:deleted:mine", "tasks:mine"]);
    });

    it("smazání oznámí vlastníkovo smazání dřív, než sdílení zmizí s úkolem", async () => {
      await service.delete("task-1", "user-1");

      expect(calls).toEqual(["notify:deleted:task-1", "task:task-1"]);
    });

    it("smazání cizího úkolu nesmaže jeho událost v kalendáři ani nic neoznámí", async () => {
      vi.mocked(repo.findById).mockResolvedValue(undefined);

      await service.delete("foreign", "user-1", { deleteFromCalendar: true });

      expect(calls).toEqual([]);
    });
  });

  describe("dávkové zápisy", () => {
    it("reorder zapíše všechna pořadí jedním voláním", async () => {
      const items = Array.from({ length: 200 }, (_, i) => ({ id: `t${i}`, sortOrder: i }));

      await service.reorder("user-1", items);

      expect(repo.updateSortOrders).toHaveBeenCalledTimes(1);
      expect(repo.updateSortOrders).toHaveBeenCalledWith("user-1", items);
      expect(repo.updateSortOrder).not.toHaveBeenCalled();
    });

    it("import vloží všechny úkoly jedním voláním a řadí je nad stávající", async () => {
      const listRepo = makeListRepo({
        findByUser: vi
          .fn()
          .mockResolvedValue([
            makeList({ id: "default-list", isDefault: true }),
            makeList({ id: "work-list", name: "Work", isDefault: false }),
          ]),
      });
      service = new TaskService(repo, listRepo);
      vi.mocked(repo.findMinSortOrder).mockImplementation(async (listId: string) =>
        listId === "work-list" ? 10 : undefined,
      );

      const result = await service.importTasks("user-1", [
        { title: "A" },
        { title: "B", listName: "work", isCompleted: true },
        { title: "C", listName: "Work" },
        { title: "D" },
      ]);

      expect(result.importedCount).toBe(4);
      expect(repo.create).not.toHaveBeenCalled();
      expect(repo.update).not.toHaveBeenCalled();
      expect(repo.findMinSortOrder).toHaveBeenCalledTimes(2);
      expect(repo.createMany).toHaveBeenCalledTimes(1);
      const values = vi.mocked(repo.createMany).mock.calls[0][0];
      expect(values.map((v) => [v.title, v.listId, v.sortOrder, v.isCompleted ?? false])).toEqual([
        ["A", "default-list", 0, false],
        ["B", "work-list", 9, true],
        ["C", "work-list", 8, false],
        ["D", "default-list", -1, false],
      ]);
      expect(values[1].completedAt).toBeInstanceOf(Date);
    });
  });

  describe("soubory příloh", () => {
    it("smaže soubory dřív než úkol – řádky příloh mizí s úkolem", async () => {
      const order: string[] = [];
      const files = {
        deleteFilesForTasks: vi.fn(async () => {
          order.push("files");
          return 1;
        }),
      };
      vi.mocked(repo.delete).mockImplementation(async () => {
        order.push("task");
      });
      const withFiles = new TaskService(
        repo,
        makeListRepo(),
        null,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        files,
      );

      await withFiles.delete("task-1", "user-1");

      expect(files.deleteFilesForTasks).toHaveBeenCalledWith("user-1", ["task-1"]);
      expect(order).toEqual(["files", "task"]);
    });
  });
});
