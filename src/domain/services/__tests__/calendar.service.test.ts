import { describe, it, expect, vi, beforeEach } from "vitest";
import { CalendarService, COMPLETED_FEED_DAYS } from "../calendar.service";
import type { VeventTaskData } from "@/domain/entities/calendar";
import type { ICalendarSyncRepository } from "@/domain/repositories/calendar-sync.repository";
import type { ITaskRepository } from "@/domain/repositories/task.repository";
import type { Task } from "@/domain/entities/task";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    userId: "user-1",
    listId: "list-1",
    locationId: null,
    locationRadius: null,
    title: "Test Task",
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
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makeSyncRepo(overrides: Partial<ICalendarSyncRepository> = {}): ICalendarSyncRepository {
  return {
    findByUserId: vi.fn().mockResolvedValue([]),
    findByTaskId: vi.fn().mockResolvedValue(undefined),
    findGoogleEntryByTaskId: vi.fn().mockResolvedValue(undefined),
    findCalendarTasks: vi.fn().mockResolvedValue([]),
    findTasksWithoutGoogleEvent: vi.fn().mockResolvedValue([]),
    findByIcalUid: vi.fn().mockResolvedValue(undefined),
    upsert: vi.fn().mockResolvedValue({
      id: "sync-1",
      userId: "user-1",
      taskId: "task-1",
      icalUid: "uid-1",
      etag: "etag-1",
      googleCalendarEventId: null,
      lastSyncedAt: new Date(),
    }),
    updateEtag: vi.fn().mockResolvedValue(undefined),
    deleteByTaskId: vi.fn().mockResolvedValue(undefined),
    deleteByIcalUid: vi.fn().mockResolvedValue(undefined),
    findByGoogleEventId: vi.fn().mockResolvedValue(undefined),
    updateGoogleEventId: vi.fn().mockResolvedValue(undefined),
    findByTaskIds: vi.fn().mockResolvedValue(new Map()),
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
    create: vi.fn().mockImplementation(async (values) => ({ ...makeTask(), ...values })),
    update: vi.fn().mockImplementation(async (_id, _uid, data) => ({ ...makeTask(), ...data })),
    delete: vi.fn().mockResolvedValue(undefined),
    updateSortOrder: vi.fn().mockResolvedValue(undefined),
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

function makeVevent(overrides: Partial<VeventTaskData> = {}): VeventTaskData {
  return {
    icalUid: "ext-uid-1",
    title: "External Task",
    notes: null,
    dueDate: "2026-03-15",
    dueDateEnd: null,
    rangeEnd: null,
    recurrence: null,
    isCompleted: false,
    ...overrides,
  };
}

const syncRow = (overrides = {}) => ({
  id: "sync-1",
  userId: "user-1",
  taskId: "task-1",
  icalUid: "ext-uid-1",
  etag: "old-etag",
  googleCalendarEventId: null,
  lastSyncedAt: new Date(),
  ...overrides,
});

describe("CalendarService", () => {
  let syncRepo: ICalendarSyncRepository;
  let taskRepo: ITaskRepository;
  let service: CalendarService;

  beforeEach(() => {
    syncRepo = makeSyncRepo();
    taskRepo = makeTaskRepo();
    service = new CalendarService(syncRepo, taskRepo);
  });

  describe("getCalendarTasks", () => {
    const items = () => [
      { task: makeTask({ id: "1", dueDate: "2026-03-15T14:00" }), icalUid: "uid-1" },
      { task: makeTask({ id: "2", dueDate: "2026-03-15" }), icalUid: null },
      {
        task: makeTask({ id: "3", dueDate: "2026-03-16", forceCalendarSync: true }),
        icalUid: null,
      },
      {
        task: makeTask({ id: "4", dueDate: "2026-03-17", dueDateEnd: "2026-03-19" }),
        icalUid: null,
      },
    ];

    it("bez „synchronizovat vše“ vrátí úkoly s časem a vynucené", async () => {
      vi.mocked(syncRepo.findCalendarTasks).mockResolvedValue(items());

      const result = await service.getCalendarTasks("user-1", false);

      expect(result.map((i) => i.task.id)).toEqual(["1", "3"]);
      expect(result[0].icalUid).toBe("uid-1");
    });

    it("rozsahy dnů přidá s volbou pro rozsahy, všechno s „synchronizovat vše“", async () => {
      vi.mocked(syncRepo.findCalendarTasks).mockResolvedValue(items());

      expect((await service.getCalendarTasks("user-1", false, true)).map((i) => i.task.id)).toEqual(
        ["1", "3", "4"],
      );
      expect(await service.getCalendarTasks("user-1", true)).toHaveLength(4);
    });

    it("úkoly i jejich UID načte jedním dotazem a dokončené jen za poslední období", async () => {
      const now = new Date("2026-06-01T00:00:00Z");

      await service.getCalendarTasks("user-1", true, false, now);

      expect(syncRepo.findCalendarTasks).toHaveBeenCalledTimes(1);
      const since = vi.mocked(syncRepo.findCalendarTasks).mock.calls[0][1];
      expect(now.getTime() - since.getTime()).toBe(COMPLETED_FEED_DAYS * 86_400_000);
      expect(taskRepo.findPlanned).not.toHaveBeenCalled();
      expect(syncRepo.findByTaskId).not.toHaveBeenCalled();
    });
  });

  describe("collectionVersion", () => {
    it("mění se jen se změnou úkolů nebo jejich počtu", () => {
      const a = { task: makeTask({ id: "1", updatedAt: new Date(1000) }), icalUid: null };
      const b = { task: makeTask({ id: "2", updatedAt: new Date(2000) }), icalUid: null };

      expect(service.collectionVersion([a, b])).toBe(service.collectionVersion([b, a]));
      expect(service.collectionVersion([a, b])).not.toBe(service.collectionVersion([b]));
      expect(service.collectionVersion([a])).not.toBe(
        service.collectionVersion([{ ...a, task: { ...a.task, updatedAt: new Date(1500) } }]),
      );
      expect(service.collectionVersion([])).toBe("0-0");
    });
  });

  describe("findTaskByIcalUid", () => {
    it("najde úkol přes UID, které mu dal klient", async () => {
      vi.mocked(syncRepo.findByIcalUid).mockResolvedValue(syncRow({ taskId: "task-9" }));
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask({ id: "task-9" }));

      const found = await service.findTaskByIcalUid("user-1", "ext-uid-1");

      expect(taskRepo.findById).toHaveBeenCalledWith("task-9", "user-1");
      expect(found?.task.id).toBe("task-9");
    });

    it("úkol bez záznamu najde podle jeho id – pod ním se klientům podává", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask({ id: "task-1" }));

      const found = await service.findTaskByIcalUid("user-1", "task-1");

      expect(taskRepo.findById).toHaveBeenCalledWith("task-1", "user-1");
      expect(found?.task.id).toBe("task-1");
      expect(found?.syncEntry).toBeUndefined();
    });

    it("cizí nebo neexistující úkol nenajde", async () => {
      expect(await service.findTaskByIcalUid("user-1", "someone-elses-task")).toBeUndefined();
    });
  });

  describe("upsertFromIcal", () => {
    it("creates new task when icalUid not found", async () => {
      const result = await service.upsertFromIcal("user-1", "list-1", makeVevent());

      expect(taskRepo.create).toHaveBeenCalledOnce();
      expect(syncRepo.upsert).toHaveBeenCalledOnce();
      expect(result.task.title).toBe("External Task");
      expect(result.created).toBe(true);
    });

    it("nový úkol dostane konec i opakování z události", async () => {
      await service.upsertFromIcal(
        "user-1",
        "list-1",
        makeVevent({
          dueDate: "2026-03-15",
          dueDateEnd: "2026-03-17",
          rangeEnd: "2026-03-17",
          recurrence: "YEARLY",
        }),
      );

      expect(vi.mocked(taskRepo.create).mock.calls[0][0]).toMatchObject({
        dueDate: "2026-03-15",
        dueDateEnd: "2026-03-17",
        recurrence: "YEARLY",
      });
    });

    it("updates existing task when icalUid found", async () => {
      vi.mocked(syncRepo.findByIcalUid).mockResolvedValue(syncRow());
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask({ dueDate: "2026-03-10" }));

      await service.upsertFromIcal(
        "user-1",
        "list-1",
        makeVevent({ title: "Updated Task", notes: "Updated notes", dueDate: "2026-03-20" }),
      );

      expect(taskRepo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({
          title: "Updated Task",
          notes: "Updated notes",
          dueDate: "2026-03-20",
        }),
      );
      expect(taskRepo.create).not.toHaveBeenCalled();
    });

    it("úprava úkolu bez záznamu (UID = id úkolu) nezaloží duplicitu", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask({ id: "task-1" }));

      const result = await service.upsertFromIcal(
        "user-1",
        "list-1",
        makeVevent({ icalUid: "task-1", title: "Přejmenováno" }),
      );

      expect(taskRepo.create).not.toHaveBeenCalled();
      expect(taskRepo.update).toHaveBeenCalledWith(
        "task-1",
        "user-1",
        expect.objectContaining({ title: "Přejmenováno" }),
      );
      expect(result.created).toBe(false);
      expect(syncRepo.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: "task-1", icalUid: "task-1" }),
      );
    });

    it("zapíše konec z události", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-03-15T09:00", dueDateEnd: null }),
      );

      await service.upsertFromIcal(
        "user-1",
        "list-1",
        makeVevent({
          icalUid: "task-1",
          dueDate: "2026-03-15T09:00",
          rangeEnd: "2026-03-15T12:00",
        }),
      );

      expect(vi.mocked(taskRepo.update).mock.calls[0][2]).toMatchObject({
        dueDateEnd: "2026-03-15T12:00",
      });
    });

    it("opakování, které klient neumí vyjádřit, nechá být; odebrané opakování zruší", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-03-15", recurrence: "MONTHLY_LAST" }),
      );

      await service.upsertFromIcal(
        "user-1",
        "list-1",
        makeVevent({ icalUid: "task-1", recurrence: undefined }),
      );
      expect(vi.mocked(taskRepo.update).mock.calls[0][2]).not.toHaveProperty("recurrence");

      await service.upsertFromIcal(
        "user-1",
        "list-1",
        makeVevent({ icalUid: "task-1", recurrence: null }),
      );
      expect(vi.mocked(taskRepo.update).mock.calls[1][2]).toMatchObject({ recurrence: null });
    });

    it("úprava z klienta dokončený úkol neodškrtne a z názvu nepřenese značku hotovo", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({ isCompleted: true, completedAt: new Date("2026-03-01"), title: "Zubař" }),
      );

      await service.upsertFromIcal(
        "user-1",
        "list-1",
        makeVevent({ icalUid: "task-1", title: "✓ Zubař", isCompleted: false }),
      );

      const updates = vi.mocked(taskRepo.update).mock.calls[0][2];
      expect(updates).not.toHaveProperty("isCompleted");
      expect(updates).not.toHaveProperty("completedAt");
      expect(updates.title).toBe("Zubař");
    });

    it("ruční připomínku nepřepíše, automatickou posune s termínem", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-03-15", reminderAt: "2026-03-01" }),
      );
      await service.upsertFromIcal(
        "user-1",
        "list-1",
        makeVevent({ icalUid: "task-1", dueDate: "2026-03-20" }),
      );
      expect(vi.mocked(taskRepo.update).mock.calls[0][2]).not.toHaveProperty("reminderAt");

      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-03-15", reminderAt: "2026-03-15" }),
      );
      await service.upsertFromIcal(
        "user-1",
        "list-1",
        makeVevent({ icalUid: "task-1", dueDate: "2026-03-20" }),
      );
      expect(vi.mocked(taskRepo.update).mock.calls[1][2]).toMatchObject({
        reminderAt: "2026-03-20",
      });
    });

    it("creates task then updates isCompleted when new task is completed", async () => {
      const createdTask = makeTask({ id: "new-task" });
      const completedTask = makeTask({ id: "new-task", isCompleted: true });
      vi.mocked(taskRepo.create).mockResolvedValue(createdTask);
      vi.mocked(taskRepo.update).mockResolvedValue(completedTask);

      const result = await service.upsertFromIcal(
        "user-1",
        "list-1",
        makeVevent({ icalUid: "ext-uid-completed", isCompleted: true }),
      );

      expect(taskRepo.update).toHaveBeenCalledWith(
        "new-task",
        "user-1",
        expect.objectContaining({ isCompleted: true }),
      );
      expect(result.task.isCompleted).toBe(true);
    });
  });

  describe("deleteFromIcal", () => {
    it("deletes task and sync entry", async () => {
      vi.mocked(syncRepo.findByIcalUid).mockResolvedValue(syncRow());
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask());

      await service.deleteFromIcal("user-1", "ext-uid-1");

      expect(taskRepo.delete).toHaveBeenCalledWith("task-1", "user-1");
      expect(syncRepo.deleteByTaskId).toHaveBeenCalledWith("task-1");
    });

    it("smaže i úkol bez záznamu, podávaný pod svým id", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask({ id: "task-7" }));

      await service.deleteFromIcal("user-1", "task-7");

      expect(taskRepo.delete).toHaveBeenCalledWith("task-7", "user-1");
    });

    it("does nothing when icalUid not found", async () => {
      await service.deleteFromIcal("user-1", "nonexistent-uid");
      expect(taskRepo.delete).not.toHaveBeenCalled();
    });
  });

  describe("generateEtag", () => {
    it("returns etag from task.updatedAt", () => {
      const task = makeTask({ updatedAt: new Date("2026-03-15T12:00:00Z") });
      expect(service.generateEtag(task)).toBe(`"${task.updatedAt.getTime()}"`);
    });
  });
});
