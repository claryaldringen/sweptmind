import { test, expect } from "./fixtures";
import {
  addTask,
  createTaskViaApi,
  detailPanel,
  gql,
  openTaskDetail,
  serverTasks,
  taskRow,
  visibleTaskTitles,
  waitForMutation,
} from "./helpers";

/**
 * The Apollo cache is persisted in IndexedDB and painted before the network answers.
 * After a reload the list must show what the server has: nothing lost, nothing resurrected,
 * nothing twice.
 */
test.describe("Task state survives a reload", () => {
  test("create, complete, uncomplete and delete", async ({ page, list }) => {
    const stamp = Date.now();
    const keep = `Keep ${stamp}`;
    const done = `Done ${stamp}`;
    const gone = `Gone ${stamp}`;

    await addTask(page, keep);
    await addTask(page, done);
    await addTask(page, gone);
    // New tasks go on top
    expect(await visibleTaskTitles(page)).toEqual([gone, done, keep]);

    // Complete one
    const completed = waitForMutation(page, "ToggleTaskCompleted");
    await taskRow(page, done).getByRole("checkbox").click();
    await completed;
    await expect(page.getByRole("button", { name: "Completed (1)" })).toBeVisible();

    // Delete another
    await taskRow(page, gone).hover();
    await taskRow(page, gone).getByRole("button", { name: "Delete" }).click();
    const deleted = waitForMutation(page, "DeleteTask");
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await deleted;
    await expect(taskRow(page, gone)).toHaveCount(0);

    await page.reload();
    await expect(taskRow(page, keep)).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await visibleTaskTitles(page)).toEqual([keep]);
    await page.getByRole("button", { name: "Completed (1)" }).click();
    await expect(taskRow(page, done).getByRole("checkbox")).toBeChecked();
    await expect(taskRow(page, gone)).toHaveCount(0);

    // Uncomplete: back among the active tasks, the "Completed" section disappears
    const uncompleted = waitForMutation(page, "ToggleTaskCompleted");
    await taskRow(page, done).getByRole("checkbox").click();
    await uncompleted;
    await expect(page.getByRole("button", { name: /^Completed \(/ })).toHaveCount(0);
    await expect(taskRow(page, done).getByRole("checkbox")).not.toBeChecked();

    await page.reload();
    await expect(taskRow(page, keep)).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("button", { name: /^Completed \(/ })).toHaveCount(0);
    expect((await visibleTaskTitles(page)).sort()).toEqual([done, keep].sort());

    const stored = await serverTasks(page, list.id);
    expect(stored.map((t) => [t.title, t.isCompleted]).sort()).toEqual(
      [
        [done, false],
        [keep, false],
      ].sort(),
    );
  });

  // Completed tasks are loaded in pages, apart from the active set. A change to one of
  // them must show in the list at once, not only after the next reload.
  test("a completed task edited or deleted from its page changes in the list at once", async ({
    page,
    list,
  }) => {
    const stamp = Date.now();
    const keep = `Keep ${stamp}`;
    const done = `Done ${stamp}`;
    const renamed = `Done renamed ${stamp}`;

    await addTask(page, keep);
    await addTask(page, done);
    const completed = waitForMutation(page, "ToggleTaskCompleted");
    await taskRow(page, done).getByRole("checkbox").click();
    await completed;
    await expect(page.getByRole("button", { name: "Completed (1)" })).toBeVisible();

    // After a reload the task comes from a page of completed tasks
    await page.reload();
    await expect(taskRow(page, keep)).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Completed (1)" }).click();
    await expect(taskRow(page, done).getByRole("checkbox")).toBeChecked();

    // Rename it in the detail panel
    const panel = await openTaskDetail(page, done);
    const title = panel.locator("textarea").first();
    await expect(title).toHaveValue(done);
    const updated = waitForMutation(page, "UpdateTask");
    await title.fill(renamed);
    await title.press("Enter");
    await updated;

    await expect(taskRow(page, renamed)).toHaveCount(1);
    await expect(taskRow(page, done)).toHaveCount(0);
    await expect(detailPanel(page).locator("textarea").first()).toHaveValue(renamed);
    await expect(taskRow(page, renamed).getByRole("checkbox")).toBeChecked();
    await expect(page.getByRole("button", { name: "Completed (1)" })).toBeVisible();

    await page.getByTestId("task-detail-close").click();
    await expect(detailPanel(page)).toHaveCount(0);
    await expect(taskRow(page, renamed)).toHaveCount(1);
    expect((await serverTasks(page, list.id)).map((t) => t.title).sort()).toEqual(
      [keep, renamed].sort(),
    );

    // Delete it: the row and the "Completed" section go away without a reload
    await taskRow(page, renamed).hover();
    await taskRow(page, renamed).getByRole("button", { name: "Delete" }).click();
    const deleted = waitForMutation(page, "DeleteTask");
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await deleted;
    await expect(taskRow(page, renamed)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Completed \(/ })).toHaveCount(0);
    expect(await visibleTaskTitles(page)).toEqual([keep]);
  });

  test("a task deleted elsewhere is not resurrected from the persisted cache", async ({
    page,
    list,
  }) => {
    const stamp = Date.now();
    const stays = `Stays ${stamp}`;
    const deletedElsewhere = `Deleted elsewhere ${stamp}`;
    const createdElsewhere = `Created elsewhere ${stamp}`;

    await addTask(page, stays);
    await addTask(page, deletedElsewhere);
    // Let the debounced cache write reach IndexedDB with both tasks in it
    await page.waitForTimeout(1500);

    // "Another device": straight to the API, the page's cache knows nothing about it
    const tasks = await serverTasks(page, list.id);
    const victim = tasks.find((t) => t.title === deletedElsewhere)!;
    await gql(page, `mutation ($id: String!) { deleteTask(id: $id) }`, { id: victim.id });
    await createTaskViaApi(page, { listId: list.id, title: createdElsewhere });

    await page.reload();
    await expect(taskRow(page, createdElsewhere)).toBeVisible();
    await expect(taskRow(page, deletedElsewhere)).toHaveCount(0);
    await expect(taskRow(page, stays)).toHaveCount(1);
    await expect(page.getByTestId("task-row")).toHaveCount(2);
  });
});
