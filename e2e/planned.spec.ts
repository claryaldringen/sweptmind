import { test, expect } from "./fixtures";
import { addTask, openTaskDetail, pickDueDate, taskRow } from "./helpers";

test.describe("Planned view", () => {
  test("navigates to planned page and shows heading", async ({ page }) => {
    await page.goto("/planned");

    await expect(page.getByRole("heading", { name: "Planned" })).toBeVisible();
  });

  test("shows grouped task sections or empty state", async ({ page }) => {
    await page.goto("/planned");
    await expect(page.getByRole("heading", { name: "Planned" })).toBeVisible();

    // Either time-based groups or the empty state
    const groupHeader = page.getByRole("main").getByRole("heading", { level: 2 }).first();
    const emptyState = page.getByText("No planned tasks");
    await expect(groupHeader.or(emptyState)).toBeVisible();
  });

  test("displays task with due date", async ({ page, list }) => {
    const title = `Planned E2E ${Date.now()}`;
    await addTask(page, title);
    const panel = await openTaskDetail(page, title);

    await pickDueDate(page, "Today");
    await expect(panel.getByRole("button", { name: /^Due / })).toBeVisible();

    await page.goto("/planned");

    // Listed under "Today", with the name of its list
    const today = page.getByRole("main").locator("div", {
      has: page.getByRole("heading", { level: 2, name: "Today", exact: true }),
    });
    await expect(today.last().getByTestId("task-row").filter({ hasText: title })).toBeVisible();
    await expect(taskRow(page, title)).toContainText(list.name);
  });
});
