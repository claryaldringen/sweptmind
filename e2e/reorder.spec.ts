import { test, expect, type Page } from "./fixtures";
import {
  createTaskViaApi,
  serverTasks,
  taskRow,
  visibleTaskTitles,
  waitForMutation,
} from "./helpers";

async function center(page: Page, title: string) {
  const box = await taskRow(page, title).boundingBox();
  if (!box) throw new Error(`Row "${title}" is not on screen`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, height: box.height };
}

test.describe("Reordering tasks", () => {
  test("drag and drop order persists after reload", async ({ page, list }) => {
    const stamp = Date.now();
    const titles = [`First ${stamp}`, `Second ${stamp}`, `Third ${stamp}`];
    // Each new task goes on top, so create them bottom-up
    for (const title of [...titles].reverse()) {
      await createTaskViaApi(page, { listId: list.id, title });
    }
    await page.reload();
    await expect(taskRow(page, titles[2])).toBeVisible();
    expect(await visibleTaskTitles(page)).toEqual(titles);

    // Drag "Third" above "First" – dnd-kit needs real pointer movement past its 8 px threshold
    const from = await center(page, titles[2]);
    const to = await center(page, titles[0]);
    const reordered = waitForMutation(page, "ReorderTasks");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y - 12, { steps: 4 });
    await page.mouse.move(to.x, to.y - to.height / 4, { steps: 20 });
    await page.mouse.up();

    const expected = [titles[2], titles[0], titles[1]];
    await expect.poll(() => visibleTaskTitles(page)).toEqual(expected);
    const body = await (await reordered).json();
    expect(body.errors).toBeUndefined();

    expect((await serverTasks(page, list.id)).map((t) => t.title)).toEqual(expected);

    await page.reload();
    await expect(taskRow(page, titles[2])).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await visibleTaskTitles(page)).toEqual(expected);
  });

  // FIXME (app bug, not fixed): the arrow keys of a keyboard drag are also handled by the
  // task list navigation (TaskSelectionProvider, document keydown), which opens the detail
  // panel of the neighbouring task on every press. The layout shifts under the drag and the
  // drop is lost about one time in four – the list stays in "dragging" state and no
  // ReorderTasks mutation is sent. Enable this test once the navigation ignores arrows
  // while a drag is active.
  test.fixme("keyboard reordering (Space, arrows, Space) persists after reload", async ({
    page,
    list,
  }) => {
    const stamp = Date.now();
    const titles = [`Alpha ${stamp}`, `Beta ${stamp}`, `Gamma ${stamp}`];
    for (const title of [...titles].reverse()) {
      await createTaskViaApi(page, { listId: list.id, title });
    }
    await page.reload();
    await expect(taskRow(page, titles[0])).toBeVisible();
    expect(await visibleTaskTitles(page)).toEqual(titles);

    // The sortable wrapper of the row is the focusable drag handle
    const handle = page
      .getByRole("listitem")
      .filter({ has: taskRow(page, titles[0]) })
      .locator("> div");
    await handle.focus();
    const reordered = waitForMutation(page, "ReorderTasks");
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Space");
    await reordered;

    const expected = [titles[1], titles[2], titles[0]];
    await expect.poll(() => visibleTaskTitles(page)).toEqual(expected);
    expect((await serverTasks(page, list.id)).map((t) => t.title)).toEqual(expected);

    await page.reload();
    await expect(taskRow(page, titles[0])).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await visibleTaskTitles(page)).toEqual(expected);
  });
});
