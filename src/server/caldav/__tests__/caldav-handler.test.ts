import { describe, it, expect, vi, beforeEach } from "vitest";
import { CalDavHandler } from "../caldav-handler";
import type { CalendarService } from "@/domain/services/calendar.service";
import type { IUserRepository } from "@/domain/repositories/user.repository";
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
    dueDate: "2026-03-15T14:30",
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
    updatedAt: new Date("2026-01-02T00:00:00Z"),
    ...overrides,
  };
}

const etagOf = (task: Task) => `"${task.updatedAt.getTime()}"`;

const user = {
  id: "user-1",
  calendarSyncAll: false,
  calendarSyncDateRange: false,
  calendarTargetListId: "list-1",
  timeZone: "Europe/Prague",
};

const vevent = (uid: string, summary = "Edited") =>
  [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `SUMMARY:${summary}`,
    "DTSTART:20260315T133000Z",
    "DTEND:20260315T143000Z",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

describe("CalDavHandler", () => {
  let calendar: {
    [K in
      | "getCalendarTasks"
      | "collectionVersion"
      | "findTaskByIcalUid"
      | "upsertFromIcal"
      | "deleteFromIcal"
      | "generateEtag"]: ReturnType<typeof vi.fn>;
  };
  let handler: CalDavHandler;

  beforeEach(() => {
    calendar = {
      getCalendarTasks: vi.fn().mockResolvedValue([]),
      collectionVersion: vi.fn().mockReturnValue("1767312000000-2"),
      findTaskByIcalUid: vi.fn().mockResolvedValue(undefined),
      upsertFromIcal: vi.fn(),
      deleteFromIcal: vi.fn(),
      generateEtag: vi.fn().mockImplementation(etagOf),
    };
    handler = new CalDavHandler(
      calendar as unknown as CalendarService,
      {
        findByCalendarToken: vi.fn(),
        getTimeZone: vi.fn().mockResolvedValue("Europe/Prague"),
      } as unknown as IUserRepository,
    );
  });

  describe("PROPFIND", () => {
    it("ctag kolekce se odvozuje z úkolů, ne z času dotazu", async () => {
      const first = await handler.handlePropfind("tok", "/calendars/tasks/", user);
      const second = await handler.handlePropfind("tok", "/calendars/tasks/", user);

      expect(first.body).toContain("1767312000000-2");
      expect(first.body).toBe(second.body);
    });
  });

  describe("REPORT", () => {
    const items = [
      { task: makeTask({ id: "task-1" }), icalUid: "uid-a" },
      { task: makeTask({ id: "task-2" }), icalUid: null },
    ];

    it("calendar-query vrátí href a etag každého úkolu z jednoho načtení", async () => {
      calendar.getCalendarTasks.mockResolvedValue(items);

      const result = await handler.handleReport("tok", user, "<c:calendar-query/>");

      expect(calendar.getCalendarTasks).toHaveBeenCalledTimes(1);
      expect(result.body).toContain("/api/caldav/tok/calendars/tasks/uid-a.ics");
      // A task without a sync row is served under its own id
      expect(result.body).toContain("/api/caldav/tok/calendars/tasks/task-2.ics");
      expect(result.body).toContain(etagOf(items[0].task).replace(/"/g, '"'));
    });

    it("multiget vrátí jen vyžádané úkoly, ať má href jakýkoli prefix jmenného prostoru", async () => {
      calendar.getCalendarTasks.mockResolvedValue(items);
      const body = `<C:calendar-multiget xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
        <D:href>/api/caldav/tok/calendars/tasks/task-2.ics</D:href>
      </C:calendar-multiget>`;

      const result = await handler.handleReport("tok", user, body);

      expect(result.body).toContain("task-2.ics");
      expect(result.body).not.toContain("uid-a.ics");
      expect(result.body).toContain("BEGIN:VEVENT");
    });
  });

  describe("GET", () => {
    it("jeden úkol načte podle UID, ne výpisem všech", async () => {
      calendar.findTaskByIcalUid.mockResolvedValue({ task: makeTask(), syncEntry: undefined });

      const result = await handler.handleGet("tok", user, "task-1");

      expect(result.status).toBe(200);
      expect(result.body).toContain("UID:task-1");
      expect(result.etag).toBe(etagOf(makeTask()));
      expect(calendar.getCalendarTasks).not.toHaveBeenCalled();
    });

    it("úkol mimo rozsah synchronizace nepodá", async () => {
      calendar.findTaskByIcalUid.mockResolvedValue({
        task: makeTask({ dueDate: "2026-03-15" }),
        syncEntry: undefined,
      });

      expect((await handler.handleGet("tok", user, "task-1")).status).toBe(404);
    });
  });

  describe("PUT", () => {
    const stored = makeTask({ updatedAt: new Date("2026-02-01T10:00:00Z") });

    beforeEach(() => {
      calendar.upsertFromIcal.mockResolvedValue({
        task: makeTask({ updatedAt: new Date("2026-02-02T10:00:00Z") }),
        created: false,
      });
    });

    it("If-Match porovná s etagem, který klient dostal (z úkolu), ne s uloženým v sync záznamu", async () => {
      calendar.findTaskByIcalUid.mockResolvedValue({
        task: stored,
        syncEntry: { icalUid: "task-1", etag: '"something-older"' },
      });

      const result = await handler.handlePut("tok", user, "task-1", vevent("task-1"), {
        ifMatch: etagOf(stored),
      });

      expect(result.status).toBe(204);
      expect(result.etag).toBe(`"${new Date("2026-02-02T10:00:00Z").getTime()}"`);
      expect(calendar.upsertFromIcal).toHaveBeenCalledWith(
        "user-1",
        "list-1",
        expect.objectContaining({ icalUid: "task-1", dueDate: "2026-03-15T14:30" }),
        "Europe/Prague",
      );
    });

    it("zastaralý If-Match odmítne 412 a nic nezapíše", async () => {
      calendar.findTaskByIcalUid.mockResolvedValue({ task: stored, syncEntry: undefined });

      const result = await handler.handlePut("tok", user, "task-1", vevent("task-1"), {
        ifMatch: '"1"',
      });

      expect(result.status).toBe(412);
      expect(calendar.upsertFromIcal).not.toHaveBeenCalled();
    });

    it("If-Match na úkol, který už není, odmítne", async () => {
      const result = await handler.handlePut("tok", user, "gone", vevent("gone"), {
        ifMatch: '"1"',
      });

      expect(result.status).toBe(412);
    });

    it("If-None-Match: * nepřepíše existující úkol", async () => {
      calendar.findTaskByIcalUid.mockResolvedValue({ task: stored, syncEntry: undefined });

      const result = await handler.handlePut("tok", user, "task-1", vevent("task-1"), {
        ifNoneMatch: "*",
      });

      expect(result.status).toBe(412);
    });

    it("nový úkol vrátí 201", async () => {
      calendar.upsertFromIcal.mockResolvedValue({ task: makeTask(), created: true });

      const result = await handler.handlePut("tok", user, "new", vevent("new"), {
        ifNoneMatch: "*",
      });

      expect(result.status).toBe(201);
    });

    it("bez cílového seznamu nebo s neplatnými daty vrátí 400", async () => {
      expect((await handler.handlePut("tok", user, "x", "nonsense")).status).toBe(400);
      expect(
        (await handler.handlePut("tok", { ...user, calendarTargetListId: null }, "x", vevent("x")))
          .status,
      ).toBe(400);
    });
  });
});
