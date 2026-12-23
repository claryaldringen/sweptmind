import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  GoogleCalendarService,
  describePullStats,
  googleEventIdForTask,
} from "../google-calendar.service";
import type { IUserRepository } from "../../repositories/user.repository";
import type { ICalendarSyncRepository } from "../../repositories/calendar-sync.repository";
import type { IGoogleCalendarClient } from "../../ports/google-calendar-client";
import type { ITaskRepository } from "../../repositories/task.repository";
import type { IListRepository } from "../../repositories/list.repository";
import type { Task } from "../../entities/task";
import type { CalendarSync } from "../../entities/calendar-sync";

// ---------------------------------------------------------------------------
// Factories
// ---------------------------------------------------------------------------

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
    dueDate: "2025-06-15T10:00:00.000Z",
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
    createdAt: new Date("2025-01-01"),
    updatedAt: new Date("2025-01-01"),
    ...overrides,
  };
}

function makeSyncEntry(overrides: Partial<CalendarSync> = {}): CalendarSync {
  return {
    id: "sync-1",
    userId: "user-1",
    taskId: "task-1",
    icalUid: "sweptmind-task-1",
    etag: '"1234"',
    googleCalendarEventId: null,
    lastSyncedAt: new Date("2025-01-01"),
    ...overrides,
  };
}

const defaultSettings = {
  enabled: true,
  direction: "both",
  calendarId: "primary",
  syncToken: null,
  channelId: null,
  channelExpiry: null,
  targetListId: "list-1",
  syncAll: false,
  syncDateRange: false,
};

function makeUserRepo(overrides: Partial<IUserRepository> = {}): IUserRepository {
  return {
    findById: vi.fn(),
    findByEmail: vi.fn(),
    delete: vi.fn(),
    create: vi.fn(),
    findByCalendarToken: vi.fn(),
    getCalendarToken: vi.fn().mockResolvedValue("token"),
    regenerateCalendarToken: vi.fn().mockResolvedValue("new-token"),
    updateCalendarSyncAll: vi.fn(),
    getCalendarSyncAll: vi.fn().mockResolvedValue(false),
    updateCalendarSyncDateRange: vi.fn(),
    getCalendarSyncDateRange: vi.fn().mockResolvedValue(false),
    updateCalendarTargetListId: vi.fn(),
    getCalendarTargetListId: vi.fn().mockResolvedValue(null),
    updateOnboardingCompleted: vi.fn(),
    updatePassword: vi.fn(),
    createPasswordResetToken: vi.fn().mockResolvedValue(null),
    validatePasswordResetToken: vi.fn().mockResolvedValue(null),
    deletePasswordResetToken: vi.fn(),
    updateAiEnabled: vi.fn(),
    updateClientSettings: vi.fn(),
    updateLlmModel: vi.fn(),
    updateGoogleCalendarEnabled: vi.fn(),
    getGoogleCalendarEnabled: vi.fn().mockResolvedValue(true),
    updateGoogleCalendarDirection: vi.fn(),
    getGoogleCalendarDirection: vi.fn().mockResolvedValue("both"),
    updateGoogleCalendarSyncToken: vi.fn(),
    updateGoogleCalendarChannel: vi.fn(),
    updateGoogleCalendarTargetListId: vi.fn(),
    getGoogleCalendarTargetListId: vi.fn().mockResolvedValue(null),
    getGoogleCalendarSettings: vi.fn().mockResolvedValue({ ...defaultSettings }),
    findUsersWithGoogleCalendarEnabled: vi.fn().mockResolvedValue([]),
    findUsersWithExpiringChannels: vi.fn().mockResolvedValue([]),
    updateSharingDefaultList: vi.fn(),
    getTimeZone: vi.fn().mockResolvedValue(null),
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
    findByGoogleEventId: vi.fn().mockResolvedValue(undefined),
    upsert: vi.fn().mockResolvedValue(makeSyncEntry()),
    updateEtag: vi.fn(),
    updateGoogleEventId: vi.fn(),
    deleteByTaskId: vi.fn(),
    deleteByIcalUid: vi.fn(),
    findByTaskIds: vi.fn().mockResolvedValue(new Map()),
    ...overrides,
  };
}

function makeGcalClient(overrides: Partial<IGoogleCalendarClient> = {}): IGoogleCalendarClient {
  return {
    insertEvent: vi.fn().mockResolvedValue({ id: "gcal-event-1", summary: "Test" }),
    patchEvent: vi.fn().mockResolvedValue({ id: "gcal-event-1", summary: "Test" }),
    getEvent: vi.fn().mockResolvedValue(null),
    deleteEvent: vi.fn(),
    clearTokens: vi.fn(),
    listEvents: vi.fn().mockResolvedValue({ items: [], nextSyncToken: "token-1" }),
    watchEvents: vi
      .fn()
      .mockResolvedValue({ expiration: String(Date.now() + 86400000), resourceId: "res-1" }),
    stopChannel: vi.fn(),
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
    create: vi.fn().mockImplementation(async (values) => ({
      ...makeTask(),
      ...values,
      id: `task-${Date.now()}`,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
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

function makeListRepo(overrides: Partial<IListRepository> = {}): IListRepository {
  return {
    findDefault: vi.fn().mockResolvedValue(undefined),
    findById: vi.fn().mockResolvedValue(undefined),
    findByIds: vi.fn().mockResolvedValue([]),
    findByUser: vi.fn().mockResolvedValue([
      {
        id: "list-1",
        name: "Tasks",
        userId: "user-1",
        isDefault: true,
        groupId: null,
        sortOrder: 0,
        createdAt: new Date(),
      },
    ]),
    findByGroup: vi.fn().mockResolvedValue([]),
    findMaxSortOrder: vi.fn().mockResolvedValue(undefined),
    create: vi.fn(),
    update: vi.fn(),
    deleteNonDefault: vi.fn(),
    updateSortOrder: vi.fn(),
    ungroupByGroupId: vi.fn(),
    deleteManyNonDefault: vi.fn(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GoogleCalendarService", () => {
  let userRepo: IUserRepository;
  let syncRepo: ICalendarSyncRepository;
  let gcalClient: IGoogleCalendarClient;
  let taskRepo: ITaskRepository;
  let listRepo: IListRepository;
  let service: GoogleCalendarService;

  beforeEach(() => {
    process.env.AUTH_SECRET ??= "test-secret";
    userRepo = makeUserRepo();
    syncRepo = makeSyncRepo();
    gcalClient = makeGcalClient();
    taskRepo = makeTaskRepo();
    listRepo = makeListRepo();
    service = new GoogleCalendarService(userRepo, syncRepo, gcalClient, taskRepo, listRepo);
  });

  // -------------------------------------------------------------------------
  // pushTask
  // -------------------------------------------------------------------------

  describe("pushTask – formát času události", () => {
    beforeEach(() => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(undefined);
      vi.mocked(gcalClient.insertEvent).mockResolvedValue({
        id: "gcal-new",
        summary: "x",
        start: { date: "2027-01-18" },
        end: { date: "2027-01-19" },
      });
    });

    function insertedEvent() {
      return vi.mocked(gcalClient.insertEvent).mock.calls[0][2];
    }

    it("pošle místní čas úkolu se sekundami a časovým pásmem uživatele (RFC3339)", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        timeZone: "Europe/Prague",
      });

      await service.pushTask("user-1", makeTask({ dueDate: "2027-01-18T12:00", dueDateEnd: null }));

      expect(insertedEvent().start).toEqual({
        dateTime: "2027-01-18T12:00:00",
        timeZone: "Europe/Prague",
      });
      expect(insertedEvent().end).toEqual({
        dateTime: "2027-01-18T13:00:00",
        timeZone: "Europe/Prague",
      });
    });

    it("bez známého pásma použije Europe/Prague", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        timeZone: null,
      });

      await service.pushTask("user-1", makeTask({ dueDate: "2026-10-27T10:45", dueDateEnd: null }));

      expect(insertedEvent().start).toEqual({
        dateTime: "2026-10-27T10:45:00",
        timeZone: "Europe/Prague",
      });
    });

    it("výchozí hodinová délka přejde přes půlnoc", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        timeZone: "America/New_York",
      });

      await service.pushTask("user-1", makeTask({ dueDate: "2026-12-31T23:30", dueDateEnd: null }));

      expect(insertedEvent().end).toEqual({
        dateTime: "2027-01-01T00:30:00",
        timeZone: "America/New_York",
      });
    });

    it("použije konec úkolu", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        timeZone: "Europe/Prague",
      });

      await service.pushTask(
        "user-1",
        makeTask({ dueDate: "2027-01-18T12:00", dueDateEnd: "2027-01-18T14:15" }),
      );

      expect(insertedEvent().end).toEqual({
        dateTime: "2027-01-18T14:15:00",
        timeZone: "Europe/Prague",
      });
    });

    it("starší čas s posunem převede na místní čas s pásmem", async () => {
      await service.pushTask(
        "user-1",
        makeTask({ dueDate: "2026-10-27T10:45:00+01:00", dueDateEnd: "2026-10-27T11:30:00+01:00" }),
      );

      expect(insertedEvent().start).toEqual({
        dateTime: "2026-10-27T10:45:00",
        timeZone: "Europe/Prague",
      });
      expect(insertedEvent().end).toEqual({
        dateTime: "2026-10-27T11:30:00",
        timeZone: "Europe/Prague",
      });
    });

    it("čas v UTC bez konce dostane hodinovou délku v místním čase", async () => {
      await service.pushTask(
        "user-1",
        makeTask({ dueDate: "2026-10-27T10:45:00Z", dueDateEnd: null }),
      );

      expect(insertedEvent().end).toEqual({
        dateTime: "2026-10-27T12:45:00",
        timeZone: "Europe/Prague",
      });
    });

    it("opakovaný úkol pošle s pravidlem opakování", async () => {
      await service.pushTask(
        "user-1",
        makeTask({ dueDate: "2026-10-19T18:00", dueDateEnd: null, recurrence: "WEEKLY:1" }),
      );

      expect(insertedEvent().recurrence).toEqual(["RRULE:FREQ=WEEKLY;BYDAY=MO"]);
    });

    it("úprava události zruší opakování odebrané v aplikaci", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(
        makeSyncEntry({ googleCalendarEventId: "gcal-1" }),
      );

      await service.pushTask("user-1", makeTask({ dueDate: "2026-10-19T18:00", recurrence: null }));

      expect(vi.mocked(gcalClient.patchEvent).mock.calls[0][3].recurrence).toEqual([]);
    });
  });

  describe("findTasksInCalendar", () => {
    it("vrátí úkoly uživatele, které mají událost v kalendáři", async () => {
      vi.mocked(syncRepo.findByTaskIds).mockResolvedValue(
        new Map([
          ["a", makeSyncEntry({ taskId: "a", googleCalendarEventId: "ev-a" })],
          ["b", makeSyncEntry({ taskId: "b", googleCalendarEventId: null })],
          [
            "c",
            makeSyncEntry({ taskId: "c", userId: "someone-else", googleCalendarEventId: "ev-c" }),
          ],
        ]),
      );

      expect(await service.findTasksInCalendar("user-1", ["a", "b", "c", "d"])).toEqual(["a"]);
    });

    it("při vypnuté synchronizaci nebo jen importu nevrátí nic", async () => {
      vi.mocked(syncRepo.findByTaskIds).mockResolvedValue(
        new Map([["a", makeSyncEntry({ taskId: "a", googleCalendarEventId: "ev-a" })]]),
      );

      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        direction: "pull",
      });
      expect(await service.findTasksInCalendar("user-1", ["a"])).toEqual([]);

      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        enabled: false,
      });
      expect(await service.findTasksInCalendar("user-1", ["a"])).toEqual([]);
    });
  });

  describe("pullChanges – import událostí", () => {
    const event = (overrides: Record<string, unknown>) => ({
      id: "ev-1",
      summary: "Schůzka",
      start: { dateTime: "2026-10-20T08:00:00Z" },
      end: { dateTime: "2026-10-20T09:00:00Z" },
      ...overrides,
    });

    function pull(items: ReturnType<typeof event>[]) {
      vi.mocked(gcalClient.listEvents).mockResolvedValue({ items });
      return service.pullChanges("user-1");
    }

    it("narozeniny, svátky a upravené výskyty série neimportuje", async () => {
      const stats = await pull([
        event({ id: "b", eventType: "birthday" }),
        event({ id: "h", organizer: { email: "cs.czech#holiday@group.v.calendar.google.com" } }),
        event({ id: "x", recurringEventId: "series-1" }),
      ]);

      expect(taskRepo.create).not.toHaveBeenCalled();
      expect(stats).toMatchObject({ events: 3, created: 0, skipped: 3 });
    });

    it("dříve naimportované narozeniny smaže", async () => {
      vi.mocked(syncRepo.findByGoogleEventId).mockResolvedValue(
        makeSyncEntry({ taskId: "task-b", icalUid: "gcal-b" }),
      );

      const stats = await pull([event({ id: "b", eventType: "birthday" })]);

      expect(taskRepo.delete).toHaveBeenCalledWith("task-b", "user-1");
      expect(syncRepo.deleteByTaskId).toHaveBeenCalledWith("task-b");
      expect(stats).toMatchObject({ events: 1, deleted: 1, skipped: 0 });
    });

    it("opakovanou sérii založí jako jeden úkol s opakováním od nejbližšího výskytu", async () => {
      await pull([
        event({
          start: { date: "2024-01-08" },
          end: { date: "2024-01-09" },
          recurrence: ["RRULE:FREQ=YEARLY"],
        }),
      ]);

      expect(taskRepo.create).toHaveBeenCalledTimes(1);
      const created = vi.mocked(taskRepo.create).mock.calls[0][0];
      expect(created.recurrence).toBe("YEARLY");
      expect(created.dueDate! >= new Date().toISOString().slice(0, 10)).toBe(true);
      expect(created.dueDate!.slice(5)).toBe("01-08");
    });

    it("čas uloží v místním formátu aplikace", async () => {
      await pull([event({})]);

      const created = vi.mocked(taskRepo.create).mock.calls[0][0];
      expect(created.dueDate).toBe("2026-10-20T10:00");
      expect(created.dueDateEnd).toBeNull();
    });

    it("u existujícího úkolu zapíše jen změny a nechá ruční připomínku", async () => {
      vi.mocked(syncRepo.findByGoogleEventId).mockResolvedValue(
        makeSyncEntry({ taskId: "task-1", icalUid: "gcal-ev-1" }),
      );
      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({
          title: "Schůzka",
          notes: null,
          dueDate: "2026-10-20T10:00",
          dueDateEnd: null,
          reminderAt: "2026-10-01",
          recurrence: null,
        }),
      );

      await pull([
        event({
          start: { dateTime: "2026-10-21T08:00:00Z" },
          end: { dateTime: "2026-10-21T09:00:00Z" },
        }),
      ]);

      expect(taskRepo.update).toHaveBeenCalledWith("task-1", "user-1", {
        dueDate: "2026-10-21T10:00",
      });
    });

    it("úkol poslaný z aplikace se po návratu z Google nezmění", async () => {
      vi.mocked(syncRepo.findByGoogleEventId).mockResolvedValue(
        makeSyncEntry({ taskId: "task-1", icalUid: "sweptmind-task-1" }),
      );
      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({
          title: "Schůzka",
          notes: null,
          dueDate: "2026-10-20T10:00",
          dueDateEnd: null,
          reminderAt: "2026-10-19",
          recurrence: "WEEKLY:2",
        }),
      );

      // Pushed before recurrence was sent to Google → the event has none
      await pull([event({})]);

      expect(taskRepo.update).not.toHaveBeenCalled();
    });
  });

  describe("pushTask", () => {
    it("přeskočí když je sync vypnutý", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        enabled: false,
      });

      await service.pushTask("user-1", makeTask());

      expect(gcalClient.insertEvent).not.toHaveBeenCalled();
      expect(gcalClient.patchEvent).not.toHaveBeenCalled();
    });

    it("přeskočí když je direction='pull'", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        direction: "pull",
      });

      await service.pushTask("user-1", makeTask());

      expect(gcalClient.insertEvent).not.toHaveBeenCalled();
      expect(gcalClient.patchEvent).not.toHaveBeenCalled();
    });

    it("vytvoří nový event když neexistuje sync záznam", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(undefined);
      vi.mocked(gcalClient.insertEvent).mockResolvedValue({
        id: "gcal-new",
        summary: "Test task",
        start: { dateTime: "2025-06-15T10:00:00.000Z" },
        end: { dateTime: "2025-06-15T11:00:00.000Z" },
      });

      const task = makeTask();
      await service.pushTask("user-1", task);

      expect(gcalClient.insertEvent).toHaveBeenCalledWith(
        "user-1",
        "primary",
        expect.objectContaining({ summary: "Test task" }),
      );
      expect(syncRepo.upsert).toHaveBeenCalledWith({
        userId: "user-1",
        taskId: "task-1",
        icalUid: "sweptmind-task-1",
        etag: expect.any(String),
      });
      expect(syncRepo.updateGoogleEventId).toHaveBeenCalledWith("sync-1", "gcal-new");
    });

    it("patchne existující event když sync záznam má googleCalendarEventId", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(
        makeSyncEntry({ googleCalendarEventId: "gcal-existing" }),
      );

      await service.pushTask("user-1", makeTask());

      expect(gcalClient.patchEvent).toHaveBeenCalledWith(
        "user-1",
        "primary",
        "gcal-existing",
        expect.objectContaining({ summary: "Test task" }),
      );
      expect(gcalClient.insertEvent).not.toHaveBeenCalled();
    });

    it("vytvoří all-day event pro date-only dueDate", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        syncAll: true,
      });
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(undefined);

      const task = makeTask({ dueDate: "2025-06-15" });
      await service.pushTask("user-1", task);

      expect(gcalClient.insertEvent).toHaveBeenCalledWith(
        "user-1",
        "primary",
        expect.objectContaining({
          start: { date: "2025-06-15" },
          end: { date: "2025-06-16" },
        }),
      );
    });

    it("přeskočí date-only task když syncAll=false", async () => {
      const task = makeTask({ dueDate: "2025-06-15" });
      await service.pushTask("user-1", task);

      expect(gcalClient.insertEvent).not.toHaveBeenCalled();
    });

    it("přeskočí date-range task když syncDateRange=false", async () => {
      const task = makeTask({ dueDate: "2025-06-15", dueDateEnd: "2025-06-17" });
      await service.pushTask("user-1", task);

      expect(gcalClient.insertEvent).not.toHaveBeenCalled();
    });

    it("pushne date-range task když syncDateRange=true", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        syncDateRange: true,
      });
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(undefined);

      const task = makeTask({ dueDate: "2025-06-15", dueDateEnd: "2025-06-17" });
      await service.pushTask("user-1", task);

      expect(gcalClient.insertEvent).toHaveBeenCalled();
    });

    it("syncs date-only task when forceCalendarSync is true", async () => {
      const task = makeTask({ dueDate: "2026-03-15", forceCalendarSync: true });
      await service.pushTask("user-1", task);
      expect(gcalClient.insertEvent).toHaveBeenCalled();
    });

    it("přeskočí task bez dueDate", async () => {
      const task = makeTask({ dueDate: null });
      await service.pushTask("user-1", task);

      expect(gcalClient.insertEvent).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // deleteTaskEvent
  // -------------------------------------------------------------------------

  describe("deleteTaskEvent", () => {
    it("smaže event a sync záznam", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(
        makeSyncEntry({ googleCalendarEventId: "gcal-to-delete" }),
      );

      await service.deleteTaskEvent("user-1", "task-1");

      expect(gcalClient.deleteEvent).toHaveBeenCalledWith("user-1", "primary", "gcal-to-delete");
      expect(syncRepo.deleteByIcalUid).toHaveBeenCalledWith("user-1", "sweptmind-task-1");
      // The link goes first — the webhook about the deletion must not find it
      expect(vi.mocked(syncRepo.deleteByIcalUid).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(gcalClient.deleteEvent).mock.invocationCallOrder[0],
      );
    });

    it("přeskočí když neexistuje sync záznam", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(undefined);

      await service.deleteTaskEvent("user-1", "task-1");

      expect(gcalClient.deleteEvent).not.toHaveBeenCalled();
      expect(syncRepo.deleteByTaskId).not.toHaveBeenCalled();
    });

    it("přeskočí když sync záznam nemá googleCalendarEventId", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(
        makeSyncEntry({ googleCalendarEventId: null }),
      );

      await service.deleteTaskEvent("user-1", "task-1");

      expect(gcalClient.deleteEvent).not.toHaveBeenCalled();
      expect(syncRepo.deleteByTaskId).not.toHaveBeenCalled();
    });

    it("přeskočí když je sync vypnutý", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        enabled: false,
      });

      await service.deleteTaskEvent("user-1", "task-1");

      expect(gcalClient.deleteEvent).not.toHaveBeenCalled();
    });

    it("přeskočí když je direction='pull'", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        direction: "pull",
      });

      await service.deleteTaskEvent("user-1", "task-1");

      expect(gcalClient.deleteEvent).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // pushUnsyncedTasks
  // -------------------------------------------------------------------------

  describe("pushUnsyncedTasks", () => {
    const inserted = {
      id: "gcal-new",
      summary: "Test",
      start: { dateTime: "2025-06-15T10:00:00Z" },
      end: { dateTime: "2025-06-15T11:00:00Z" },
    };

    it("pošle úkoly bez události, které vrátí dotaz na nesynchronizované", async () => {
      vi.mocked(syncRepo.findTasksWithoutGoogleEvent).mockResolvedValue([
        makeTask({ id: "t1", dueDate: "2025-06-15T10:00" }),
        makeTask({ id: "t2", dueDate: "2025-06-16T14:00" }),
      ]);
      vi.mocked(gcalClient.insertEvent).mockResolvedValue(inserted);

      const pushed = await service.pushUnsyncedTasks("user-1");

      expect(pushed).toBe(2);
      expect(gcalClient.insertEvent).toHaveBeenCalledTimes(2);
    });

    it("nenačítá všechny úkoly uživatele – ptá se jen na nedokončené bez události v rozsahu", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        syncDateRange: true,
      });

      await service.pushUnsyncedTasks("user-1");

      expect(taskRepo.findByUser).not.toHaveBeenCalled();
      expect(syncRepo.findTasksWithoutGoogleEvent).toHaveBeenCalledWith(
        "user-1",
        { syncAll: false, syncDateRange: true },
        expect.any(Number),
      );
    });

    it("returns 0 when sync is disabled", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        enabled: false,
      });

      const pushed = await service.pushUnsyncedTasks("user-1");

      expect(pushed).toBe(0);
      expect(syncRepo.findTasksWithoutGoogleEvent).not.toHaveBeenCalled();
    });

    it("returns 0 when direction is pull-only", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        direction: "pull",
      });

      const pushed = await service.pushUnsyncedTasks("user-1");

      expect(pushed).toBe(0);
    });

    it("continues pushing when individual task fails", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(syncRepo.findTasksWithoutGoogleEvent).mockResolvedValue([
        makeTask({ id: "t1", dueDate: "2025-06-15T10:00" }),
        makeTask({ id: "t2", dueDate: "2025-06-16T10:00" }),
      ]);
      vi.mocked(gcalClient.insertEvent)
        .mockRejectedValueOnce(new Error("API error"))
        .mockResolvedValueOnce(inserted);

      const pushed = await service.pushUnsyncedTasks("user-1");

      expect(pushed).toBe(1);
    });

    it("úkol, který se nedaří poslat, zkouší znovu až po prodlevě, a ta roste", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date("2026-01-10T08:00:00Z"));
        vi.mocked(syncRepo.findTasksWithoutGoogleEvent).mockResolvedValue([
          makeTask({ id: "t1", dueDate: "2026-06-15T10:00" }),
        ]);
        vi.mocked(gcalClient.insertEvent).mockRejectedValue(new Error("API error"));

        await service.pushUnsyncedTasks("user-1");
        expect(gcalClient.insertEvent).toHaveBeenCalledTimes(1);

        // The next cron run a minute later leaves it alone
        vi.advanceTimersByTime(60_000);
        await service.pushUnsyncedTasks("user-1");
        expect(gcalClient.insertEvent).toHaveBeenCalledTimes(1);

        // After 5 minutes it's tried again; the second failure doubles the wait
        vi.advanceTimersByTime(5 * 60_000);
        await service.pushUnsyncedTasks("user-1");
        expect(gcalClient.insertEvent).toHaveBeenCalledTimes(2);

        vi.advanceTimersByTime(6 * 60_000);
        await service.pushUnsyncedTasks("user-1");
        expect(gcalClient.insertEvent).toHaveBeenCalledTimes(2);

        vi.advanceTimersByTime(5 * 60_000);
        vi.mocked(gcalClient.insertEvent).mockResolvedValue(inserted);
        expect(await service.pushUnsyncedTasks("user-1")).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // -------------------------------------------------------------------------
  // pullChanges
  // -------------------------------------------------------------------------

  describe("pullChanges", () => {
    it("přeskočí když je sync vypnutý", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        enabled: false,
      });

      expect(await service.pullChanges("user-1")).toBeNull();
      expect(gcalClient.listEvents).not.toHaveBeenCalled();
    });

    it("přeskočí když je direction='push'", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        direction: "push",
      });

      await service.pullChanges("user-1");

      expect(gcalClient.listEvents).not.toHaveBeenCalled();
    });

    it("stáhne změny a uloží syncToken", async () => {
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [
          {
            id: "ev-1",
            summary: "Meeting",
            start: { dateTime: "2025-06-15T10:00:00Z" },
            end: { dateTime: "2025-06-15T11:00:00Z" },
          },
        ],
        nextSyncToken: "new-token",
      });

      const stats = await service.pullChanges("user-1");

      expect(gcalClient.listEvents).toHaveBeenCalledWith("user-1", "primary", undefined);
      expect(userRepo.updateGoogleCalendarSyncToken).toHaveBeenCalledWith("user-1", "new-token");
      expect(taskRepo.create).toHaveBeenCalled();
      expect(stats).toEqual({
        events: 1,
        created: 1,
        updated: 0,
        deleted: 0,
        skipped: 0,
        failed: 0,
        fullSync: true,
      });
      expect(describePullStats(stats)).toBe(
        "1 events (full sync): 1 created, 0 updated, 0 deleted, 0 unchanged",
      );
    });

    it("použije existující syncToken", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        syncToken: "existing-token",
      });

      await service.pullChanges("user-1");

      expect(gcalClient.listEvents).toHaveBeenCalledWith("user-1", "primary", "existing-token");
    });
  });
  // -------------------------------------------------------------------------
  // Dokončení úkolu
  // -------------------------------------------------------------------------

  describe("dokončený úkol", () => {
    const linked = () => makeSyncEntry({ googleCalendarEventId: "gcal-existing" });

    it("dokončení událost nezruší – zůstane potvrzená a označená jako hotová", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(linked());

      await service.pushTask("user-1", makeTask({ isCompleted: true, title: "Zubař" }));

      const patch = vi.mocked(gcalClient.patchEvent).mock.calls[0][3];
      expect(patch.status).not.toBe("cancelled");
      expect(patch.summary).toBe("✓ Zubař");
      expect(patch.extendedProperties?.private).toMatchObject({ sweptmindCompleted: "1" });
      expect(gcalClient.deleteEvent).not.toHaveBeenCalled();
    });

    it("po vrácení dokončení zmizí značka z názvu", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(linked());

      await service.pushTask("user-1", makeTask({ isCompleted: false, title: "Zubař" }));

      const patch = vi.mocked(gcalClient.patchEvent).mock.calls[0][3];
      expect(patch.summary).toBe("Zubař");
      expect(patch.extendedProperties?.private).toMatchObject({ sweptmindCompleted: "0" });
    });

    it("dokončený úkol bez události novou nedostane", async () => {
      await service.pushTask("user-1", makeTask({ isCompleted: true }));

      expect(gcalClient.insertEvent).not.toHaveBeenCalled();
    });

    it("pull nikdy nesmaže dokončený úkol, ani když je událost v Google zrušená", async () => {
      vi.mocked(syncRepo.findByGoogleEventId).mockResolvedValue(linked());
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask({ isCompleted: true }));
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [
          {
            id: "gcal-existing",
            status: "cancelled",
            start: { date: "2026-01-01" },
            end: { date: "2026-01-02" },
          },
        ],
      });

      const stats = await service.pullChanges("user-1");

      expect(taskRepo.delete).not.toHaveBeenCalled();
      expect(stats).toMatchObject({ deleted: 0, skipped: 1 });
      // The dead link is dropped so the task isn't tied to a deleted event
      expect(syncRepo.deleteByIcalUid).toHaveBeenCalledWith("user-1", "sweptmind-task-1");
    });

    it("zrušená událost dál smaže nedokončený úkol", async () => {
      vi.mocked(syncRepo.findByGoogleEventId).mockResolvedValue(linked());
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask({ isCompleted: false }));
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [
          {
            id: "gcal-existing",
            status: "cancelled",
            start: { date: "2026-01-01" },
            end: { date: "2026-01-02" },
          },
        ],
      });

      const stats = await service.pullChanges("user-1");

      expect(taskRepo.delete).toHaveBeenCalledWith("task-1", "user-1");
      expect(stats).toMatchObject({ deleted: 1 });
    });

    it("značku hotovo z názvu při pullu nepřenese do úkolu", async () => {
      vi.mocked(syncRepo.findByGoogleEventId).mockResolvedValue(linked());
      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({ isCompleted: true, title: "Zubař", dueDate: "2026-10-20T10:00" }),
      );
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [
          {
            id: "gcal-existing",
            summary: "✓ Zubař",
            start: { dateTime: "2026-10-20T08:00:00Z" },
            end: { dateTime: "2026-10-20T09:00:00Z" },
            extendedProperties: { private: { sweptmindCompleted: "1" } },
          },
        ],
      });

      await service.pullChanges("user-1");

      expect(taskRepo.update).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Duplicity a rozsah synchronizace
  // -------------------------------------------------------------------------

  describe("pushTask – duplicity", () => {
    it("id události odvodí z id úkolu (jen znaky, které Google dovolí)", () => {
      const id = googleEventIdForTask("3F2504E0-4F89-41D3-9A0C-0305E82C3301");
      expect(id).toBe("sm3f2504e04f8941d39a0c0305e82c3301");
      expect(googleEventIdForTask("task-1")).toMatch(/^sm[0-9a-v]{5,}$/);
      expect(googleEventIdForTask("úkol/1")).toMatch(/^sm[0-9a-f]{64}$/);
      expect(googleEventIdForTask("task-1")).toBe(googleEventIdForTask("task-1"));
    });

    it("novou událost vloží pod odvozeným id a s id úkolu ve vlastnostech", async () => {
      await service.pushTask("user-1", makeTask());

      const event = vi.mocked(gcalClient.insertEvent).mock.calls[0][2];
      expect(event.id).toBe(googleEventIdForTask("task-1"));
      expect(event.extendedProperties?.private).toMatchObject({ sweptmindTaskId: "task-1" });
    });

    it("když id už v kalendáři je (souběžný push), událost jen upraví a druhou nezaloží", async () => {
      vi.mocked(gcalClient.insertEvent).mockResolvedValue(null);
      vi.mocked(gcalClient.patchEvent).mockResolvedValue({
        id: googleEventIdForTask("task-1"),
        start: { date: "2025-06-15" },
        end: { date: "2025-06-16" },
      });

      await service.pushTask("user-1", makeTask());

      expect(gcalClient.insertEvent).toHaveBeenCalledTimes(1);
      expect(gcalClient.patchEvent).toHaveBeenCalledWith(
        "user-1",
        "primary",
        googleEventIdForTask("task-1"),
        expect.objectContaining({ status: "confirmed" }),
      );
      expect(syncRepo.updateGoogleEventId).toHaveBeenCalledWith(
        "sync-1",
        googleEventIdForTask("task-1"),
      );
    });

    it("úkol se záznamem z CalDAV dostane událost na tentýž záznam, ne na druhý", async () => {
      vi.mocked(syncRepo.findByTaskId).mockResolvedValue(
        makeSyncEntry({ id: "caldav-row", icalUid: "ABC-123@icloud" }),
      );

      await service.pushTask("user-1", makeTask());

      expect(syncRepo.upsert).not.toHaveBeenCalled();
      expect(syncRepo.updateGoogleEventId).toHaveBeenCalledWith("caldav-row", "gcal-event-1");
    });

    it("pull nezaloží druhý úkol z vlastní události, jejíž záznam ještě není zapsaný", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask({ dueDate: "2026-10-20T10:00" }));
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [
          {
            id: googleEventIdForTask("task-1"),
            summary: "Test task",
            start: { dateTime: "2026-10-20T08:00:00Z" },
            end: { dateTime: "2026-10-20T09:00:00Z" },
            extendedProperties: { private: { sweptmindTaskId: "task-1" } },
          },
        ],
      });

      const stats = await service.pullChanges("user-1");

      expect(taskRepo.create).not.toHaveBeenCalled();
      expect(stats).toMatchObject({ created: 0, skipped: 1 });
      expect(syncRepo.updateGoogleEventId).toHaveBeenCalledWith(
        "sync-1",
        googleEventIdForTask("task-1"),
      );
    });

    it("kopii vlastní události, kterou uživatel udělal v Google, založí jako nový úkol", async () => {
      vi.mocked(taskRepo.findById).mockResolvedValue(makeTask());
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(
        makeSyncEntry({ googleCalendarEventId: googleEventIdForTask("task-1") }),
      );
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [
          {
            id: "copy-made-in-google",
            summary: "Test task",
            start: { dateTime: "2026-10-21T08:00:00Z" },
            end: { dateTime: "2026-10-21T09:00:00Z" },
            extendedProperties: { private: { sweptmindTaskId: "task-1" } },
          },
        ],
      });

      const stats = await service.pullChanges("user-1");

      expect(stats).toMatchObject({ created: 1 });
    });
  });

  describe("pushTask – úkol mimo rozsah synchronizace", () => {
    it("když úkol z rozsahu vypadne, jeho událost z Google odstraní", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(
        makeSyncEntry({ googleCalendarEventId: "gcal-existing" }),
      );

      // The time was removed and "sync all" is off
      await service.pushTask("user-1", makeTask({ dueDate: "2026-06-15" }));

      expect(gcalClient.deleteEvent).toHaveBeenCalledWith("user-1", "primary", "gcal-existing");
      expect(syncRepo.deleteByIcalUid).toHaveBeenCalledWith("user-1", "sweptmind-task-1");
      expect(gcalClient.patchEvent).not.toHaveBeenCalled();
    });

    it("záznam, pod kterým úkol zná klient CalDAV, zůstane a jen ztratí odkaz na událost", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(
        makeSyncEntry({ icalUid: "ABC-123@icloud", googleCalendarEventId: "gcal-existing" }),
      );

      await service.pushTask("user-1", makeTask({ dueDate: "2026-06-15" }));

      expect(syncRepo.updateGoogleEventId).toHaveBeenCalledWith("sync-1", null);
      expect(syncRepo.deleteByIcalUid).not.toHaveBeenCalled();
    });

    it("událost naimportovanou z Google nesmaže – celodenní se jen upraví", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(
        makeSyncEntry({ icalUid: "gcal-ev-1", googleCalendarEventId: "ev-1" }),
      );

      await service.pushTask("user-1", makeTask({ dueDate: "2026-06-15", title: "Dovolená" }));

      expect(gcalClient.deleteEvent).not.toHaveBeenCalled();
      expect(gcalClient.patchEvent).toHaveBeenCalledWith(
        "user-1",
        "primary",
        "ev-1",
        expect.objectContaining({ summary: "Dovolená" }),
      );
    });

    it("když událost v Google už není, založí úkolu z aplikace novou", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(
        makeSyncEntry({ googleCalendarEventId: "gone" }),
      );
      vi.mocked(gcalClient.patchEvent).mockResolvedValueOnce(null);

      await service.pushTask("user-1", makeTask());

      expect(gcalClient.insertEvent).toHaveBeenCalledTimes(1);
    });
  });

  describe("pushTask – opakování událostí z Google", () => {
    const imported = () => makeSyncEntry({ icalUid: "gcal-ev-1", googleCalendarEventId: "ev-1" });

    it("nepřepíše pravidlo, které úkol neumí vyjádřit (úkol bez opakování)", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(imported());

      await service.pushTask("user-1", makeTask({ recurrence: null }));

      expect(vi.mocked(gcalClient.patchEvent).mock.calls[0][3]).not.toHaveProperty("recurrence");
    });

    it("zachová konec série (UNTIL), když se opakování úkolu shoduje s pravidlem v Google", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(imported());
      vi.mocked(gcalClient.getEvent).mockResolvedValue({
        id: "ev-1",
        start: { date: "2026-01-01" },
        end: { date: "2026-01-02" },
        recurrence: ["RRULE:FREQ=DAILY;UNTIL=20260131"],
      });

      await service.pushTask("user-1", makeTask({ recurrence: "DAILY", dueDate: "2026-01-10" }));

      expect(vi.mocked(gcalClient.patchEvent).mock.calls[0][3]).not.toHaveProperty("recurrence");
    });

    it("změnu opakování v aplikaci do Google pošle", async () => {
      vi.mocked(syncRepo.findGoogleEntryByTaskId).mockResolvedValue(imported());
      vi.mocked(gcalClient.getEvent).mockResolvedValue({
        id: "ev-1",
        start: { date: "2026-01-01" },
        end: { date: "2026-01-02" },
        recurrence: ["RRULE:FREQ=DAILY"],
      });

      await service.pushTask("user-1", makeTask({ recurrence: "WEEKLY:1", dueDate: "2026-01-12" }));

      expect(vi.mocked(gcalClient.patchEvent).mock.calls[0][3].recurrence).toEqual([
        "RRULE:FREQ=WEEKLY;BYDAY=MO",
      ]);
    });
  });

  // -------------------------------------------------------------------------
  // pullChanges – sync token a chyby
  // -------------------------------------------------------------------------

  describe("pullChanges – sync token a chyby", () => {
    const event = (id: string) => ({
      id,
      summary: `Událost ${id}`,
      start: { dateTime: "2026-10-20T08:00:00Z" },
      end: { dateTime: "2026-10-20T09:00:00Z" },
    });

    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("token uloží až po zpracování událostí", async () => {
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [event("a")],
        nextSyncToken: "t2",
      });

      await service.pullChanges("user-1");

      expect(vi.mocked(taskRepo.create).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(userRepo.updateGoogleCalendarSyncToken).mock.invocationCallOrder[0],
      );
    });

    it("chyba u jedné události nezastaví ostatní a token se neposune", async () => {
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [event("a"), event("b"), event("c")],
        nextSyncToken: "t2",
      });
      vi.mocked(taskRepo.create).mockRejectedValueOnce(new Error("DB down"));

      const stats = await service.pullChanges("user-1");

      expect(stats).toMatchObject({ events: 3, created: 2, failed: 1 });
      expect(userRepo.updateGoogleCalendarSyncToken).not.toHaveBeenCalled();
      expect(describePullStats(stats)).toContain("1 failed");
    });

    it("událost, která selže opakovaně, synchronizaci nezablokuje natrvalo", async () => {
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [event("a")],
        nextSyncToken: "t2",
      });
      vi.mocked(taskRepo.create).mockRejectedValue(new Error("bad event"));

      await service.pullChanges("user-1");
      await service.pullChanges("user-1");
      expect(userRepo.updateGoogleCalendarSyncToken).not.toHaveBeenCalled();

      await service.pullChanges("user-1");
      expect(userRepo.updateGoogleCalendarSyncToken).toHaveBeenCalledWith("user-1", "t2");
    });

    it("když selže samotné načtení z Google, token zůstane a chyba se vrátí volajícímu", async () => {
      vi.mocked(gcalClient.listEvents).mockRejectedValue(new Error("timeout"));

      await expect(service.pullChanges("user-1")).rejects.toThrow("timeout");
      expect(userRepo.updateGoogleCalendarSyncToken).not.toHaveBeenCalled();
    });

    it("souběžné pully téhož uživatele běží po sobě, takže událost založí jen jeden úkol", async () => {
      const entries = new Map<string, CalendarSync>();
      vi.mocked(syncRepo.findByGoogleEventId).mockImplementation(async (_u, id) => entries.get(id));
      vi.mocked(syncRepo.updateGoogleEventId).mockImplementation(async (_id, eventId) => {
        if (eventId) entries.set(eventId, makeSyncEntry({ googleCalendarEventId: eventId }));
      });
      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({ title: "Událost a", dueDate: "2026-10-20T10:00" }),
      );
      vi.mocked(gcalClient.listEvents).mockResolvedValue({ items: [event("a")] });

      await Promise.all([service.pullChanges("user-1"), service.pullChanges("user-1")]);

      expect(taskRepo.create).toHaveBeenCalledTimes(1);
    });
  });

  // -------------------------------------------------------------------------
  // Webhook kanál
  // -------------------------------------------------------------------------

  describe("registerWatch", () => {
    it("starý kanál nahradí až po úspěšné registraci nového a pak ho zastaví", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        channelId: "old-channel",
      });

      await service.registerWatch("user-1", "https://example.test/webhook");

      const newChannelId = vi.mocked(gcalClient.watchEvents).mock.calls[0][2];
      expect(userRepo.updateGoogleCalendarChannel).toHaveBeenCalledTimes(1);
      expect(userRepo.updateGoogleCalendarChannel).toHaveBeenCalledWith(
        "user-1",
        newChannelId,
        expect.any(Date),
      );
      expect(gcalClient.stopChannel).toHaveBeenCalledWith("user-1", "old-channel", "res-1");
    });

    it("když registrace selže, uložený kanál zůstane (cron to zkusí znovu)", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        channelId: "old-channel",
      });
      vi.mocked(gcalClient.watchEvents).mockRejectedValue(new Error("503"));

      await expect(
        service.registerWatch("user-1", "https://example.test/webhook"),
      ).rejects.toThrow();

      expect(userRepo.updateGoogleCalendarChannel).not.toHaveBeenCalled();
    });
  });

  describe("disconnect", () => {
    it("zastaví kanál, vypne synchronizaci a zapomene tokeny", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        channelId: "live-channel",
        syncToken: "t1",
      });

      await service.disconnect("user-1", "https://example.test/webhook");

      expect(gcalClient.stopChannel).toHaveBeenCalledWith("user-1", "live-channel", "res-1");
      expect(userRepo.updateGoogleCalendarChannel).toHaveBeenCalledWith("user-1", null, null);
      expect(userRepo.updateGoogleCalendarEnabled).toHaveBeenCalledWith("user-1", false);
      expect(userRepo.updateGoogleCalendarSyncToken).toHaveBeenCalledWith("user-1", null);
      expect(gcalClient.clearTokens).toHaveBeenCalledWith("user-1");
      // Tokens are still needed to stop the channel
      expect(vi.mocked(gcalClient.stopChannel).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(gcalClient.clearTokens).mock.invocationCallOrder[0],
      );
    });

    it("odpojí i tehdy, když se kanál zastavit nepodaří", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        channelId: "live-channel",
      });
      vi.mocked(gcalClient.watchEvents).mockRejectedValue(new Error("401"));

      await service.disconnect("user-1", "https://example.test/webhook");

      expect(userRepo.updateGoogleCalendarEnabled).toHaveBeenCalledWith("user-1", false);
      expect(gcalClient.clearTokens).toHaveBeenCalledWith("user-1");
    });
  });

  // -------------------------------------------------------------------------
  // Konce a celodenní události
  // -------------------------------------------------------------------------

  describe("konec události tam a zpět", () => {
    it("celodenní rozsah posílá s koncem o den později bez ohledu na pásmo serveru", async () => {
      vi.mocked(userRepo.getGoogleCalendarSettings).mockResolvedValue({
        ...defaultSettings,
        syncAll: true,
      });

      await service.pushTask(
        "user-1",
        makeTask({ dueDate: "2026-03-28", dueDateEnd: "2026-03-29" }),
      );

      const event = vi.mocked(gcalClient.insertEvent).mock.calls[0][2];
      expect(event.start).toEqual({ date: "2026-03-28" });
      expect(event.end).toEqual({ date: "2026-03-30" });
    });

    it("výslovný hodinový konec úkolu pull nesmaže", async () => {
      vi.mocked(syncRepo.findByGoogleEventId).mockResolvedValue(
        makeSyncEntry({ googleCalendarEventId: "ev-1" }),
      );
      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-10-20T10:00", dueDateEnd: "2026-10-20T11:00" }),
      );
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [
          {
            id: "ev-1",
            summary: "Test task",
            start: { dateTime: "2026-10-20T08:00:00Z" },
            end: { dateTime: "2026-10-20T09:00:00Z" },
          },
        ],
      });

      await service.pullChanges("user-1");

      expect(taskRepo.update).not.toHaveBeenCalled();
    });

    it("konec bez času u úkolu s časem se nevrátí jako 23:59", async () => {
      vi.mocked(syncRepo.findByGoogleEventId).mockResolvedValue(
        makeSyncEntry({ googleCalendarEventId: "ev-1" }),
      );
      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-10-20T10:00", dueDateEnd: "2026-10-22" }),
      );
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [
          {
            id: "ev-1",
            summary: "Test task",
            start: { dateTime: "2026-10-20T08:00:00Z" },
            end: { dateTime: "2026-10-22T21:59:00Z" },
          },
        ],
      });

      await service.pullChanges("user-1");

      expect(taskRepo.update).not.toHaveBeenCalled();
    });

    it("konec změněný v Google se do úkolu zapíše", async () => {
      vi.mocked(syncRepo.findByGoogleEventId).mockResolvedValue(
        makeSyncEntry({ googleCalendarEventId: "ev-1" }),
      );
      vi.mocked(taskRepo.findById).mockResolvedValue(
        makeTask({ dueDate: "2026-10-20T10:00", dueDateEnd: null }),
      );
      vi.mocked(gcalClient.listEvents).mockResolvedValue({
        items: [
          {
            id: "ev-1",
            summary: "Test task",
            start: { dateTime: "2026-10-20T08:00:00Z" },
            end: { dateTime: "2026-10-20T10:30:00Z" },
          },
        ],
      });

      await service.pullChanges("user-1");

      expect(taskRepo.update).toHaveBeenCalledWith("task-1", "user-1", {
        dueDateEnd: "2026-10-20T12:30",
      });
    });
  });
});
