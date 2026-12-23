import { taskMatchesCalendarScope, type CalendarService } from "@/domain/services/calendar.service";
import type { IUserRepository } from "@/domain/repositories/user.repository";
import type { CalendarTask } from "@/domain/repositories/calendar-sync.repository";
import type { Task } from "@/domain/entities/task";
import { buildCalendar, taskToVevent, veventToTaskData } from "./ical-converter";
import {
  buildPropfindResponse,
  buildMultistatus,
  buildCalendarMultigetResponse,
} from "./xml-builder";

interface CalDavUser {
  id: string;
  calendarSyncAll: boolean;
  calendarSyncDateRange: boolean;
  calendarTargetListId: string | null;
  timeZone: string | null;
}

/** Preconditions of a PUT (RFC 7232). */
export interface PutConditions {
  ifMatch?: string | null;
  ifNoneMatch?: string | null;
}

/** Does an If-Match / If-None-Match header value cover the entity tag? */
function etagListed(header: string, etag: string): boolean {
  const weakless = (value: string) => value.trim().replace(/^W\//, "");
  return header.split(",").some((value) => value.trim() === "*" || weakless(value) === etag);
}

export class CalDavHandler {
  constructor(
    private readonly calendarService: CalendarService,
    private readonly userRepo: IUserRepository,
  ) {}

  async authenticate(token: string): Promise<CalDavUser | null> {
    const user = await this.userRepo.findByCalendarToken(token);
    if (!user) return null;
    return {
      id: user.id,
      calendarSyncAll: user.calendarSyncAll,
      calendarSyncDateRange: user.calendarSyncDateRange,
      calendarTargetListId: user.calendarTargetListId,
      timeZone: await this.userRepo.getTimeZone(user.id),
    };
  }

  private calendarTasks(user: CalDavUser): Promise<CalendarTask[]> {
    return this.calendarService.getCalendarTasks(
      user.id,
      user.calendarSyncAll,
      user.calendarSyncDateRange,
    );
  }

  private calendarData(user: CalDavUser, task: Task, icalUid: string): string {
    return buildCalendar([taskToVevent(task, icalUid, { timeZone: user.timeZone })]);
  }

  async handlePropfind(
    token: string,
    path: string,
    user?: CalDavUser,
  ): Promise<{ status: number; body: string }> {
    const base = `/api/caldav/${token}`;

    if (path === "/" || path === "") {
      return {
        status: 207,
        body: buildPropfindResponse(`${base}/`, {
          displayname: "SweptMind",
          "current-user-principal": `${base}/principal/`,
        }),
      };
    }

    if (path === "/principal/" || path === "/principal") {
      return {
        status: 207,
        body: buildPropfindResponse(`${base}/principal/`, {
          "calendar-home-set": `${base}/calendars/`,
        }),
      };
    }

    if (path === "/calendars/" || path === "/calendars") {
      return {
        status: 207,
        body: buildPropfindResponse(`${base}/calendars/`, {
          displayname: "Calendars",
        }),
      };
    }

    if (path === "/calendars/tasks/" || path === "/calendars/tasks") {
      // The ctag changes only when a task does — clients poll it to skip a full REPORT
      const version = user
        ? this.calendarService.collectionVersion(await this.calendarTasks(user))
        : String(Date.now());
      return {
        status: 207,
        body: buildPropfindResponse(`${base}/calendars/tasks/`, {
          displayname: "SweptMind Tasks",
          "resourcetype-calendar": "true",
          "supported-calendar-component-set": "VEVENT",
          getctag: `"${version}"`,
        }),
      };
    }

    return { status: 404, body: "Not Found" };
  }

  async handleReport(
    token: string,
    user: CalDavUser,
    body: string,
  ): Promise<{ status: number; body: string }> {
    const base = `/api/caldav/${token}`;
    // One query for the tasks together with their UIDs
    const tasks = await this.calendarTasks(user);
    const hrefOf = (item: CalendarTask) =>
      `${base}/calendars/tasks/${item.icalUid ?? item.task.id}.ics`;

    if (body.includes("calendar-multiget")) {
      // Any namespace prefix; clients send the hrefs percent-encoded or not
      const requested = new Set<string>();
      for (const match of body.matchAll(/<(?:[\w-]+:)?href[^>]*>([^<]+)<\/(?:[\w-]+:)?href>/gi)) {
        const href = match[1].trim();
        requested.add(href);
        try {
          requested.add(decodeURIComponent(href));
        } catch {
          // not percent-encoded
        }
      }

      const items = tasks
        .filter((item) => requested.size === 0 || requested.has(hrefOf(item)))
        .map((item) => ({
          href: hrefOf(item),
          etag: this.calendarService.generateEtag(item.task),
          calendarData: this.calendarData(user, item.task, item.icalUid ?? item.task.id),
        }));

      return { status: 207, body: buildCalendarMultigetResponse(items) };
    }

    // calendar-query: return hrefs + etags
    const items = tasks.map((item) => ({
      href: hrefOf(item),
      etag: this.calendarService.generateEtag(item.task),
    }));

    return { status: 207, body: buildMultistatus(items) };
  }

  async handleGet(
    token: string,
    user: CalDavUser,
    icalUid: string,
  ): Promise<{ status: number; body: string; etag?: string }> {
    const found = await this.calendarService.findTaskByIcalUid(user.id, icalUid);
    if (
      !found ||
      !taskMatchesCalendarScope(found.task, user.calendarSyncAll, user.calendarSyncDateRange)
    ) {
      return { status: 404, body: "Not Found" };
    }

    return {
      status: 200,
      body: this.calendarData(user, found.task, found.syncEntry?.icalUid ?? found.task.id),
      etag: this.calendarService.generateEtag(found.task),
    };
  }

  async handlePut(
    token: string,
    user: CalDavUser,
    icalUid: string,
    body: string,
    { ifMatch, ifNoneMatch }: PutConditions = {},
  ): Promise<{ status: number; body: string; etag?: string }> {
    const data = veventToTaskData(body, { timeZone: user.timeZone });
    if (!data) return { status: 400, body: "Invalid iCal data" };

    if (!user.calendarTargetListId) {
      return { status: 400, body: "No target list configured" };
    }

    // Compared with the ETag the client was actually served (derived from the task), so an
    // edit made in the app in the meantime is detected — and only such an edit
    const existing = await this.calendarService.findTaskByIcalUid(user.id, data.icalUid);
    const currentEtag = existing ? this.calendarService.generateEtag(existing.task) : null;
    if (ifMatch && (!currentEtag || !etagListed(ifMatch, currentEtag))) {
      return { status: 412, body: "Precondition Failed" };
    }
    if (ifNoneMatch && currentEtag && etagListed(ifNoneMatch, currentEtag)) {
      return { status: 412, body: "Precondition Failed" };
    }

    const { task, created } = await this.calendarService.upsertFromIcal(
      user.id,
      user.calendarTargetListId,
      data,
      user.timeZone,
    );

    return {
      status: created ? 201 : 204,
      body: "",
      etag: this.calendarService.generateEtag(task),
    };
  }

  async handleDelete(user: CalDavUser, icalUid: string): Promise<{ status: number; body: string }> {
    await this.calendarService.deleteFromIcal(user.id, icalUid);
    return { status: 204, body: "" };
  }
}
