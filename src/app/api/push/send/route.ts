import { NextRequest, NextResponse } from "next/server";
import { missedRecurrenceJob, taskReminderJob } from "@/infrastructure/container";
import { isCronAuthorized } from "@/lib/cron-auth";

// Triggered every minute by the systemd timer sweptmind-push. Missed recurring tasks
// move on first, so a task moved to today makes it into the morning digest.
export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const skippedMissed = await missedRecurrenceJob.run();
  const result = await taskReminderJob.run();
  return NextResponse.json({ ...result, skippedMissed });
}
