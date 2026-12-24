import { test, expect } from "./fixtures";

test.describe("Settings", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  });

  test("renders every section without errors", async ({ page }) => {
    // The console guard fails this test on hydration warnings and console errors
    const main = page.getByRole("main");
    for (const heading of ["Appearance", "Language", "Import tasks", "Calendar"]) {
      await expect(main.getByRole("heading", { level: 2, name: heading })).toBeVisible();
    }
    await page.waitForLoadState("networkidle");
    await main.getByRole("heading", { level: 2 }).last().scrollIntoViewIfNeeded();
    await expect(main.getByRole("heading", { level: 2, name: "Delete account" })).toBeVisible();
  });

  test("does not offer a Premium purchase when payments are not configured", async ({ page }) => {
    await page.waitForLoadState("networkidle");
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 2, name: "Appearance" })).toBeVisible();
    // No Účtárna locally: no plans, no prices, no pay button – and no crash
    await expect(main.getByText(/Premium/)).toHaveCount(0);
    await expect(main.getByRole("button", { name: /pay|buy|upgrade|subscribe/i })).toHaveCount(0);
  });

  test("switches language to Czech and back", async ({ page }) => {
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Appearance" })).toBeVisible();

    await page.getByLabel("Language").selectOption("cs");
    await expect(main.getByRole("heading", { level: 1, name: "Nastavení" })).toBeVisible();
    await expect(main.getByRole("heading", { name: "Vzhled" })).toBeVisible();
    await expect(
      page.getByRole("complementary").getByRole("link", { name: "Plánované" }),
    ).toBeVisible();

    // The choice survives a reload: the server renders Czech too (no hydration mismatch)
    await page.reload();
    await expect(main.getByRole("heading", { level: 1, name: "Nastavení" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "cs");

    await page.getByLabel("Jazyk").selectOption("en");
    await expect(main.getByRole("heading", { name: "Appearance" })).toBeVisible();
    await expect(
      page.getByRole("complementary").getByRole("link", { name: "Planned" }),
    ).toBeVisible();
  });

  test("every language loads its dictionary", async ({ page }) => {
    const main = page.getByRole("main");
    const titles: Record<string, string> = {
      de: "Einstellungen",
      fr: "Paramètres",
      es: "Ajustes",
      it: "Impostazioni",
      en: "Settings",
    };
    for (const [locale, title] of Object.entries(titles)) {
      await page.locator("#settings-language").selectOption(locale);
      await expect(main.getByRole("heading", { level: 1 })).toHaveText(title);
    }
  });

  test("switches theme to dark and light", async ({ page }) => {
    await page.getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);

    await page.getByRole("button", { name: "Light" }).click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
  });
});
