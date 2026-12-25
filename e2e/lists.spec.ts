import { test, expect } from "./fixtures";
import { gql } from "./helpers";

async function listIdByName(page: import("@playwright/test").Page, name: string) {
  const data = await gql<{ lists: { id: string; name: string }[] }>(
    page,
    `query { lists { id name } }`,
  );
  return data.lists.find((l) => l.name === name)?.id ?? null;
}

test.describe("List management", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/planned");
    await expect(page.getByRole("heading", { name: "Planned" })).toBeVisible();
  });

  test("creates a new list", async ({ page }) => {
    const listName = `E2E List ${Date.now()}`;

    await page.getByRole("button", { name: "New list" }).click();
    await page.getByPlaceholder("List name").fill(listName);
    await page.getByRole("button", { name: "Create" }).click();

    // Opens the new list, which is also in the sidebar
    await expect(page).toHaveURL(/\/lists\//);
    const sidebar = page.getByRole("complementary");
    await expect(sidebar.getByRole("link", { name: listName })).toBeVisible();
    await expect(page.getByPlaceholder("Add task")).toBeVisible();

    const id = await listIdByName(page, listName);
    expect(id).not.toBeNull();
    expect(page.url()).toContain(id!);
    await gql(page, `mutation ($id: String!) { deleteList(id: $id) }`, { id });
  });

  test("deletes a list with confirmation", async ({ page }) => {
    const listName = `Delete List ${Date.now()}`;
    await page.getByRole("button", { name: "New list" }).click();
    await page.getByPlaceholder("List name").fill(listName);
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page).toHaveURL(/\/lists\//);
    const sidebarLink = page.getByRole("complementary").getByRole("link", { name: listName });
    await expect(sidebarLink).toBeVisible();
    await expect.poll(() => listIdByName(page, listName)).not.toBeNull();

    // List menu → Delete list → confirm
    await page.getByRole("main").locator('button[aria-haspopup="menu"][data-size="icon"]').click();
    await page.getByRole("menuitem", { name: "Delete list" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByText("Are you sure?")).toBeVisible();
    await dialog.getByRole("button", { name: "Delete" }).click();

    // Gone from the sidebar and from the server, and it stays gone after a reload
    await expect(sidebarLink).toHaveCount(0);
    await expect.poll(() => listIdByName(page, listName)).toBeNull();
    await page.reload();
    await expect(page.getByRole("complementary").getByRole("link").first()).toBeVisible();
    await expect(sidebarLink).toHaveCount(0);
  });
});
