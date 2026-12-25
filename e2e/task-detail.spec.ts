import { test, expect } from "./fixtures";
import {
  addTask,
  createTaskViaApi,
  detailPanel,
  openTaskDetail,
  pickDueDate,
  serverTasks,
  taskRow,
  waitForMutation,
} from "./helpers";

test.describe("Task detail panel", () => {
  test("opens detail panel and updates URL", async ({ page, list }) => {
    const title = `Detail ${Date.now()}`;
    await addTask(page, title);

    const panel = await openTaskDetail(page, title);

    const [stored] = await serverTasks(page, list.id);
    await expect(page).toHaveURL(new RegExp(`[?&]task=${stored.id}`));
    await expect(panel.locator("textarea").first()).toHaveValue(title);
    // Attachments are a Premium feature: without Premium there is no upload button
    await expect(panel.getByRole("button", { name: "Add attachment" })).toHaveCount(0);
  });

  test("closes detail panel and clears URL", async ({ page, list: _list }) => {
    const title = `Close ${Date.now()}`;
    await addTask(page, title);
    const panel = await openTaskDetail(page, title);

    await page.getByTestId("task-detail-close").click();

    await expect(page).not.toHaveURL(/[?&]task=/);
    await expect(panel).toHaveCount(0);
    // The task itself stays in the list
    await expect(taskRow(page, title)).toBeVisible();
  });

  test("opens directly from a ?task=<id> link and closes", async ({ page, list }) => {
    const title = `Deep link ${Date.now()}`;
    const id = await createTaskViaApi(page, { listId: list.id, title });

    await page.goto(`/lists/${list.id}?task=${id}`);

    const panel = detailPanel(page);
    await expect(panel.getByPlaceholder("Add a note")).toBeVisible();
    await expect(panel.locator("textarea").first()).toHaveValue(title);

    await page.getByTestId("task-detail-close").click();
    await expect(page).not.toHaveURL(/[?&]task=/);
    await expect(panel).toHaveCount(0);
  });

  test("a ?task= link to a task that does not exist shows no panel and no error", async ({
    page,
    list,
  }) => {
    await page.goto(`/lists/${list.id}?task=00000000-0000-4000-8000-000000000000`);
    await expect(page.getByPlaceholder("Add task")).toBeVisible();
    await expect(detailPanel(page)).toHaveCount(0);
  });

  test("adds a note to a task", async ({ page, list }) => {
    const title = `Note ${Date.now()}`;
    await addTask(page, title);
    const panel = await openTaskDetail(page, title);

    const noteText = `E2E note ${Date.now()}`;
    const notes = panel.getByPlaceholder("Add a note");
    const updated = waitForMutation(page, "UpdateTask");
    await notes.fill(noteText);
    await notes.blur();
    await updated;

    // Reload and verify the note persisted
    await page.reload();
    await expect(page).toHaveURL(/[?&]task=/);
    await expect(detailPanel(page).getByPlaceholder("Add a note")).toHaveValue(noteText);
    const [stored] = await serverTasks(page, list.id);
    expect(stored.notes).toBe(noteText);
  });

  test("adds a due date to a task", async ({ page, list }) => {
    const title = `DueDate ${Date.now()}`;
    await addTask(page, title);
    const panel = await openTaskDetail(page, title);

    await pickDueDate(page, "Today");

    await expect(panel.getByRole("button", { name: /^Due / })).toBeVisible();
    // The row shows the due date as "Today"
    await expect(taskRow(page, title).getByTitle("Due date")).toContainText("Today");

    // Stored as the browser's local date, not the server's UTC date
    const localToday = await page.evaluate(() => {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    });
    const [stored] = await serverTasks(page, list.id);
    expect(stored.dueDate).toBe(localToday);
  });
});
