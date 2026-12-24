import { test, expect } from "./fixtures";
import { addTask, serverTasks, taskRow, waitForMutation } from "./helpers";

test.describe("Task CRUD", () => {
  test("creates a new task", async ({ page, list }) => {
    const title = `E2E Task ${Date.now()}`;
    await addTask(page, title);

    await expect(page.getByPlaceholder("Add task")).toHaveValue("");
    const stored = await serverTasks(page, list.id);
    expect(stored.map((t) => t.title)).toEqual([title]);
  });

  test("toggles task completion", async ({ page, list }) => {
    const title = `Toggle ${Date.now()}`;
    const row = await addTask(page, title);

    const toggled = waitForMutation(page, "ToggleTaskCompleted");
    await row.getByRole("checkbox").click();
    await toggled;

    // The task leaves the active list and is counted in the collapsed "Completed" section
    await expect(page.getByRole("button", { name: "Completed (1)" })).toBeVisible();
    await expect(row).toHaveCount(0);

    await page.getByRole("button", { name: "Completed (1)" }).click();
    await expect(taskRow(page, title).getByRole("checkbox")).toBeChecked();

    const [stored] = await serverTasks(page, list.id);
    expect(stored.isCompleted).toBe(true);
  });

  test("deletes a task with confirmation", async ({ page, list }) => {
    const title = `Delete me ${Date.now()}`;
    const row = await addTask(page, title);

    await row.hover();
    await row.getByRole("button", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByText("Are you sure?")).toBeVisible();
    const deleted = waitForMutation(page, "DeleteTask");
    await dialog.getByRole("button", { name: "Delete" }).click();
    await deleted;

    await expect(row).toHaveCount(0);
    expect(await serverTasks(page, list.id)).toEqual([]);
  });

  test("edits task title inline", async ({ page, list }) => {
    const originalTitle = `Edit me ${Date.now()}`;
    const newTitle = `${originalTitle} edited`;
    const row = await addTask(page, originalTitle);

    // Selecting the row turns its title into an inline input (desktop)
    await row.click();
    const titleInput = row.locator("input:not([type])");
    await expect(titleInput).toHaveValue(originalTitle);

    const updated = waitForMutation(page, "UpdateTask");
    await titleInput.fill(newTitle);
    await titleInput.press("Enter");
    const body = await (await updated).json();
    expect(body.errors).toBeUndefined();

    await expect(taskRow(page, newTitle)).toBeVisible();
    const [stored] = await serverTasks(page, list.id);
    expect(stored.title).toBe(newTitle);
  });
});
