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

/** The browser's local date, shifted by whole days, as YYYY-MM-DD. */
function localDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

test.describe("Recurrence and Reminder", () => {
  test("set daily recurrence on a task", async ({ page, list }) => {
    const title = `Recurrence Daily ${Date.now()}`;
    await addTask(page, title);
    const panel = await openTaskDetail(page, title);

    await panel.getByRole("button", { name: "Add recurrence" }).click();
    const updated = waitForMutation(page, "UpdateTask");
    await page.getByRole("button", { name: "Daily", exact: true }).click();
    await updated;

    await expect(panel.getByRole("button", { name: "Every day" })).toBeVisible();
    // The row shows the recurrence, and a recurring task without a date starts today
    const row = taskRow(page, title);
    await expect(row.getByTitle("Recurrence")).toContainText("Every day");
    await expect(row.getByTitle("Due date")).toContainText("Today");

    const [stored] = await serverTasks(page, list.id);
    expect(stored.recurrence).toBe("DAILY");
    expect(stored.dueDate).toBe(localDate());
  });

  test("completing a recurring task moves it to the next occurrence", async ({ page, list }) => {
    const title = `Recurring complete ${Date.now()}`;
    await createTaskViaApi(page, {
      listId: list.id,
      title,
      dueDate: localDate(),
      recurrence: "DAILY",
    });
    await page.reload();
    const row = taskRow(page, title);
    await expect(row.getByTitle("Due date")).toContainText("Today");

    const toggled = waitForMutation(page, "ToggleTaskCompleted");
    await row.getByRole("checkbox").click();
    const body = await (await toggled).json();
    expect(body.errors).toBeUndefined();

    // Not completed: it waits in "Future" with tomorrow's date, and nothing is in "Completed"
    await expect(page.getByRole("button", { name: "Future (1)" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Completed \(/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Future (1)" }).click();
    await expect(row.getByRole("checkbox")).not.toBeChecked();
    await expect(row.getByTitle("Due date")).not.toContainText("Today");

    const [stored] = await serverTasks(page, list.id);
    expect(stored).toMatchObject({
      isCompleted: false,
      dueDate: localDate(1),
      recurrence: "DAILY",
    });

    // And it is still so after a reload (the persisted cache agrees with the server)
    await page.reload();
    await expect(page.getByRole("button", { name: "Future (1)" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Completed \(/ })).toHaveCount(0);
  });

  test("set reminder on a task with a due date", async ({ page, list: _list }) => {
    const title = `Reminder ${Date.now()}`;
    await addTask(page, title);
    const panel = await openTaskDetail(page, title);

    // A due date brings a default reminder for the same day
    await pickDueDate(page, "Today");
    await expect(panel.getByRole("button", { name: /^Due / })).toBeVisible();
    const reminderButton = panel.getByRole("button", { name: /^Reminder / });
    await expect(reminderButton).toBeVisible();
    const reminder = taskRow(page, title).getByTitle("Reminder");
    await expect(reminder).toContainText("Today");

    // It can be moved to another day
    await reminderButton.click();
    const updated = waitForMutation(page, "UpdateTask");
    await page.getByRole("dialog").getByRole("button", { name: "Tomorrow", exact: true }).click();
    await updated;
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // A reminder overrides the automatic visibility: until tomorrow the task waits in "Future"
    await expect(page.getByRole("button", { name: "Future (1)" })).toBeVisible();
    await page.getByRole("button", { name: "Future (1)" }).click();
    await expect(reminder).not.toContainText("Today");
    await expect(taskRow(page, title).getByTitle("Due date")).toContainText("Today");
  });

  test("remove reminder from a task", async ({ page, list: _list }) => {
    const title = `RemoveReminder ${Date.now()}`;
    await addTask(page, title);
    const panel = await openTaskDetail(page, title);

    await panel.getByRole("button", { name: "Add reminder" }).click();
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await expect(panel.getByRole("button", { name: /^Reminder / })).toBeVisible();
    await expect(taskRow(page, title).getByTitle("Reminder")).toBeVisible();

    await panel.getByRole("button", { name: /^Reminder / }).click();
    await page.getByRole("button", { name: "Remove date" }).click();

    await expect(panel.getByRole("button", { name: "Add reminder" })).toBeVisible();
    await expect(taskRow(page, title).getByTitle("Reminder")).toHaveCount(0);
    await expect(detailPanel(page)).toBeVisible();
  });
});
