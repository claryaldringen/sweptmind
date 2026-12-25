import { test, expect, type Page } from "./fixtures";
import { addTask, detailPanel, gql, openTaskDetail, taskRow, waitForMutation } from "./helpers";

/** Creates a new tag from the open detail panel and waits until it is attached. */
async function createTagFromDetail(page: Page, tagName: string) {
  const panel = detailPanel(page);
  await panel.getByRole("button", { name: "Add tag" }).click();
  const search = page.getByPlaceholder("Search or create tag...");
  await expect(search).toBeVisible();
  await search.fill(tagName);

  const created = waitForMutation(page, "CreateTag");
  const attached = waitForMutation(page, "AddTagToTask");
  await page.getByRole("button", { name: `Create "${tagName}"` }).click();
  await created;
  await attached;
  await expect(panel.getByTestId("task-tag").filter({ hasText: tagName })).toBeVisible();
}

test.describe("Tags", () => {
  const createdTags: string[] = [];

  test.afterEach(async ({ page }) => {
    // Tags are per user, not per list – remove the ones this test made
    const data = await gql<{ tags: { id: string; name: string }[] }>(
      page,
      `query { tags { id name } }`,
    );
    for (const tag of data.tags.filter((t) => createdTags.includes(t.name))) {
      await gql(page, `mutation ($id: String!) { deleteTag(id: $id) }`, { id: tag.id });
    }
    createdTags.length = 0;
  });

  test("creates a tag from task detail and verifies it appears on the task", async ({
    page,
    list: _list,
  }) => {
    const taskTitle = `TagCreate ${Date.now()}`;
    const tagName = `tag-${Date.now()}`;
    createdTags.push(tagName);

    await addTask(page, taskTitle);
    await openTaskDetail(page, taskTitle);
    await createTagFromDetail(page, tagName);

    // The tag is also shown on the task row in the list
    await expect(taskRow(page, taskTitle)).toContainText(tagName);
  });

  test("assigns an existing tag to another task", async ({ page, list: _list }) => {
    const firstTaskTitle = `TagFirst ${Date.now()}`;
    const secondTaskTitle = `TagSecond ${Date.now()}`;
    const tagName = `existing-${Date.now()}`;
    createdTags.push(tagName);

    await addTask(page, firstTaskTitle);
    await addTask(page, secondTaskTitle);
    await openTaskDetail(page, firstTaskTitle);
    await createTagFromDetail(page, tagName);

    await openTaskDetail(page, secondTaskTitle);
    const panel = detailPanel(page);
    await expect(panel.getByTestId("task-tag")).toHaveCount(0);
    await panel.getByRole("button", { name: "Add tag" }).click();

    const attached = waitForMutation(page, "AddTagToTask");
    await page.getByRole("option", { name: tagName }).click();
    await attached;

    await expect(panel.getByTestId("task-tag").filter({ hasText: tagName })).toBeVisible();
    await expect(taskRow(page, secondTaskTitle)).toContainText(tagName);
  });

  test("removes a tag from a task", async ({ page, list: _list }) => {
    const taskTitle = `TagRemove ${Date.now()}`;
    const tagName = `removable-${Date.now()}`;
    createdTags.push(tagName);

    await addTask(page, taskTitle);
    await openTaskDetail(page, taskTitle);
    await createTagFromDetail(page, tagName);

    const badge = detailPanel(page).getByTestId("task-tag").filter({ hasText: tagName });
    const removed = waitForMutation(page, "RemoveTagFromTask");
    await badge.getByTestId("task-tag-remove").click();
    await removed;

    await expect(badge).toHaveCount(0);
    await expect(taskRow(page, taskTitle)).not.toContainText(tagName);
  });

  test("navigates to tag page via sidebar", async ({ page, list: _list }) => {
    const taskTitle = `TagNav ${Date.now()}`;
    const tagName = `navtag-${Date.now()}`;
    createdTags.push(tagName);

    await addTask(page, taskTitle);
    await openTaskDetail(page, taskTitle);
    await createTagFromDetail(page, tagName);

    // The new tag appears in the sidebar; its page lists the tagged task
    await page.getByRole("complementary").getByRole("link", { name: tagName }).click();
    await expect(page).toHaveURL(/\/tags\//);
    await expect(page.getByRole("main").locator("input.text-2xl")).toHaveValue(tagName);
    await expect(taskRow(page, taskTitle)).toBeVisible();
  });
});
