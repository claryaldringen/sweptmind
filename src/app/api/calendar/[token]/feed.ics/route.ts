import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { repos, services } from "@/infrastructure/container";
import { buildCalendar, taskToVevent } from "@/server/caldav/ical-converter";
import { resolveTimeZone } from "@/domain/services/task-notifications";

/** Bump when the feed's format changes, so clients holding an old ETag refetch it. */
const FEED_FORMAT_VERSION = 2;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const user = await repos.user.findByCalendarToken(token);
  if (!user) return new NextResponse("Unauthorized", { status: 401 });

  // Tasks and their UIDs come in one query; old completed tasks are left out
  const [items, storedTimeZone] = await Promise.all([
    services.calendar.getCalendarTasks(user.id, user.calendarSyncAll, user.calendarSyncDateRange),
    repos.user.getTimeZone(user.id),
  ]);
  const timeZone = resolveTimeZone(storedTimeZone);

  // The feed is a pure function of the tasks, the zone and the format → so is its ETag
  const version = `${FEED_FORMAT_VERSION}:${timeZone}:${services.calendar.collectionVersion(items)}`;
  const etag = `"${createHash("sha256").update(version).digest("hex").slice(0, 32)}"`;
  const headers = {
    ETag: etag,
    // Private data; a client may keep its copy but has to ask whether it is still current
    "Cache-Control": "private, no-cache",
  };

  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch?.split(",").some((value) => value.trim().replace(/^W\//, "") === etag)) {
    return new NextResponse(null, { status: 304, headers });
  }

  const ical = buildCalendar(
    items.map(({ task, icalUid }) =>
      taskToVevent(task, icalUid ?? `${task.id}@sweptmind`, { timeZone }),
    ),
    ["METHOD:PUBLISH", "X-WR-CALNAME:SweptMind", `X-WR-TIMEZONE:${timeZone}`],
  );

  return new NextResponse(ical, {
    status: 200,
    headers: {
      ...headers,
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="sweptmind.ics"',
    },
  });
}
