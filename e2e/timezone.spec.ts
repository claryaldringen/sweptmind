import { test, expect } from "./fixtures";
import {
  addTask,
  detailPanel,
  gql,
  openTaskDetail,
  pickDueDate,
  taskRow,
  waitForMutation,
} from "./helpers";

/**
 * "Today" is the user's date, not the server's (UTC). The browser runs in a time zone whose
 * calendar date differs from UTC right now, with a fresh account (the server remembers the
 * time zone per user, so the shared test user must not be switched under the other tests).
 */
const utcHour = new Date().getUTCHours();
// UTC-11 is still "yesterday" until 11:00 UTC; UTC+14 is already "tomorrow" from 10:00 UTC
const timezoneId = utcHour < 11 ? "Pacific/Pago_Pago" : "Pacific/Kiritimati";

test.use({ storageState: { cookies: [], origins: [] }, timezoneId });

function dateIn(timeZone: string, offsetDays = 0): string {
  const now = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
}

test.describe("Today in the user's time zone", () => {
  // The "report my time zone" call can fire while the account is being deleted at the end
  test.use({ allowedConsoleErrors: /Not authorized to resolve Mutation\.updateClientSettings/ });

  test("due dates and recurrence follow the browser's date, not UTC", async ({ page }) => {
    const localToday = dateIn(timezoneId);
    const localTomorrow = dateIn(timezoneId, 1);
    expect(localToday, "the test needs a zone whose date differs from UTC").not.toBe(dateIn("UTC"));

    // A fresh account
    const email = `e2e-tz-${Date.now()}@example.com`;
    await page.goto("/register");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Name").fill("E2E Timezone");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill("password123");
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.waitForURL("**/onboarding");
    await page.getByRole("button", { name: "Skip" }).click();
    await page.waitForURL(/\/(planned|lists\/)/);

    try {
      // The app reports the browser's time zone to the server shortly after it starts
      const reported = waitForMutation(page, "UpdateClientSettings");
      await page.goto("/tasks");
      await page.waitForURL("**/lists/**");
      await expect(page.getByPlaceholder("Add task")).toBeVisible();
      expect((await reported).request().postDataJSON().variables.timezone).toBe(timezoneId);

      const tasksByTitle = async () => {
        const data = await gql<{
          activeTasks: { title: string; dueDate: string | null; isCompleted: boolean }[];
        }>(page, `query { activeTasks { title dueDate isCompleted } }`);
        return new Map(data.activeTasks.map((t) => [t.title, t]));
      };

      // "Today" from the date picker is the browser's date
      const picked = `Picked today ${Date.now()}`;
      await addTask(page, picked);
      await openTaskDetail(page, picked);
      await pickDueDate(page, "Today");
      await expect(taskRow(page, picked).getByTitle("Due date")).toContainText("Today");
      expect((await tasksByTitle()).get(picked)?.dueDate).toBe(localToday);

      // A new recurrence starts "today" – a date the server works out for this user
      const recurring = `Daily ${Date.now()}`;
      await addTask(page, recurring);
      const panel = await openTaskDetail(page, recurring);
      await panel.getByRole("button", { name: "Add recurrence" }).click();
      const updated = waitForMutation(page, "UpdateTask");
      await page.getByRole("button", { name: "Daily", exact: true }).click();
      await updated;
      const row = taskRow(page, recurring);
      await expect(row.getByTitle("Due date")).toContainText("Today");
      expect((await tasksByTitle()).get(recurring)?.dueDate).toBe(localToday);

      // Completing it moves it to the user's tomorrow, where it waits in "Future"
      const toggled = waitForMutation(page, "ToggleTaskCompleted");
      await row.getByRole("checkbox").click();
      await toggled;
      await expect(page.getByRole("button", { name: "Future (1)" })).toBeVisible();
      expect((await tasksByTitle()).get(recurring)).toMatchObject({
        dueDate: localTomorrow,
        isCompleted: false,
      });

      // The task due today is still an ordinary visible task, not overdue and not "Future"
      await expect(taskRow(page, picked)).toBeVisible();
      await expect(detailPanel(page)).toBeVisible();
    } finally {
      await gql(page, `mutation ($email: String!) { deleteAccount(email: $email) }`, { email });
    }
  });
});
