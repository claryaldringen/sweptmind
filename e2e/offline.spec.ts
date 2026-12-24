import { test, expect } from "./fixtures";
import { addTask, serverTasks, taskRow, visibleTaskTitles } from "./helpers";

test.describe("Offline changes", () => {
  // Requests that fail while the browser is offline are logged by the browser and by the
  // app's error link – that is the situation under test, not a defect
  test.use({
    // "Missing field createTask": a mutation queued offline is answered without data unless it
    // has an optimisticResponse; Apollo logs that in development builds
    allowedConsoleErrors:
      /net::ERR_(INTERNET_DISCONNECTED|FAILED)|\[Network error\]|Failed to fetch|Missing field '%s' while writing result %o createTask/,
  });

  test("tasks created and completed offline are synced exactly once", async ({
    page,
    context,
    list,
  }) => {
    const stamp = Date.now();
    const existing = `Existing ${stamp}`;
    const offlineOpen = `Offline open ${stamp}`;
    const offlineDone = `Offline done ${stamp}`;

    await addTask(page, existing);
    await page.waitForLoadState("networkidle");

    await context.setOffline(true);
    await expect(page.getByText("You're offline")).toBeVisible();

    // Create two tasks offline: both appear at once
    const input = page.getByPlaceholder("Add task");
    await input.fill(offlineOpen);
    await input.press("Enter");
    await expect(taskRow(page, offlineOpen)).toBeVisible();
    await input.fill(offlineDone);
    await input.press("Enter");
    await expect(taskRow(page, offlineDone)).toBeVisible();

    // Complete a task that the server knows and one it has never heard of
    await taskRow(page, existing).getByRole("checkbox").click();
    await expect(page.getByRole("button", { name: "Completed (1)" })).toBeVisible();
    await taskRow(page, offlineDone).getByRole("checkbox").click();
    await expect(page.getByRole("button", { name: "Completed (2)" })).toBeVisible();
    expect(await visibleTaskTitles(page)).toEqual([offlineOpen]);
    await expect(page.getByText(/[45] pending changes/)).toBeVisible();

    // Nothing has reached the server yet
    const storedState = async () =>
      (await serverTasks(page, list.id)).map((t) => [t.title, t.isCompleted]).sort();
    expect(await storedState()).toEqual([[existing, false]]);

    // Back online: the queue is replayed (a moment after the browser reports the connection)
    await context.setOffline(false);
    const synced = [
      [existing, true],
      [offlineDone, true],
      [offlineOpen, false],
    ].sort();
    await expect.poll(storedState, { timeout: 20_000 }).toEqual(synced);
    await expect(page.getByText(/You're offline|Syncing|pending changes/)).toHaveCount(0);
    await expect(page.getByRole("alert").filter({ hasText: "could not be saved" })).toHaveCount(0);
    const expectState = async () => expect(await storedState()).toEqual(synced);

    // The view after sync, and again after a reload
    for (const reload of [false, true]) {
      if (reload) {
        await page.reload();
        await expect(taskRow(page, offlineOpen)).toBeVisible();
        await page.waitForLoadState("networkidle");
      }
      expect(await visibleTaskTitles(page)).toEqual([offlineOpen]);
      await expect(
        page.getByRole("button", { name: "Completed (2)" }),
        reload ? "after reload" : "after sync",
      ).toBeVisible();
    }
    await expectState();
  });
});
