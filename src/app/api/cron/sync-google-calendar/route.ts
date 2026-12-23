import { NextRequest, NextResponse } from "next/server";
import { services, repos } from "@/infrastructure/container";
import { describePullStats } from "@/domain/services/google-calendar.service";

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const users = await repos.user.findUsersWithGoogleCalendarEnabled();
  let totalPushed = 0;
  let totalPulled = 0;

  for (const user of users) {
    // Safety net for the webhook: a notification that got lost or whose pull failed would
    // otherwise never be made up for. With a sync token this is one cheap request.
    try {
      const stats = await services.googleCalendar.pullChanges(user.id);
      if (stats && stats.events > 0) {
        totalPulled += stats.events;
        console.log(`[gcal] cron pull user ${user.id}: ${describePullStats(stats)}`);
      }
    } catch (error) {
      console.error(`Failed to pull changes for user ${user.id}:`, error);
    }

    try {
      totalPushed += await services.googleCalendar.pushUnsyncedTasks(user.id);
    } catch (error) {
      console.error(`Failed to sync tasks for user ${user.id}:`, error);
    }
  }

  return NextResponse.json({
    ok: true,
    users: users.length,
    pushed: totalPushed,
    pulled: totalPulled,
  });
}
