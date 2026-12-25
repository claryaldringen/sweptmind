import { test, expect } from "./fixtures";

// Auth tests run WITHOUT the authenticated storageState
test.use({ storageState: { cookies: [], origins: [] } });

test.describe("Auth flow", () => {
  test("redirects unauthenticated user to login", async ({ page }) => {
    await page.goto("/planned");
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  });

  test("logs in with valid credentials", async ({ page }) => {
    await page.goto("/login");
    // In dev (React strict mode) the first load fires parallel session requests and each one
    // sets a fresh CSRF cookie; signing in before they settle can post a stale token.
    await page.waitForLoadState("networkidle");

    await page.getByLabel("Email").fill("test@example.com");
    await page.getByLabel("Password", { exact: true }).fill("password123");
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL("**/planned");
    await expect(page.getByRole("heading", { name: "Planned" })).toBeVisible();
  });

  test.describe("rejected sign-in", () => {
    // The credentials callback answers 401, which the browser logs
    test.use({ allowedConsoleErrors: /Failed to load resource.*401/ });

    test("shows error for invalid credentials", async ({ page }) => {
      await page.goto("/login");
      await page.waitForLoadState("networkidle");

      await page.getByLabel("Email").fill("wrong@example.com");
      await page.getByLabel("Password", { exact: true }).fill("wrongpassword");
      await page.getByRole("button", { name: "Sign in" }).click();

      await expect(page.getByText("Invalid email or password")).toBeVisible();
      await expect(page).toHaveURL(/\/login/);
    });
  });

  test.describe("new account", () => {
    // The "report my time zone" call can fire in the moment between deleting the account
    // and leaving the page; the server refuses it and the app ignores that
    test.use({ allowedConsoleErrors: /Not authorized to resolve Mutation\.updateClientSettings/ });

    test("registers a new user, who can then delete the account", async ({ page }) => {
      await page.goto("/register");
      await page.waitForLoadState("networkidle");

      const uniqueEmail = `e2e-${Date.now()}@example.com`;
      await page.getByLabel("Name").fill("E2E Test");
      await page.getByLabel("Email").fill(uniqueEmail);
      await page.getByLabel("Password", { exact: true }).fill("password123");
      await page.getByRole("button", { name: "Create an account" }).click();

      // A new account starts with the GTD onboarding; skipping it leads into the app
      await page.waitForURL("**/onboarding");
      await expect(page.getByText("Want to set up SweptMind for GTD?")).toBeVisible();
      await page.getByRole("button", { name: "Skip" }).click();

      await page.waitForURL(/\/(planned|lists\/)/);
      await expect(page.getByRole("button", { name: "New list" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Planned" })).toBeVisible();

      // Settings → Delete account: needs the e-mail typed in, then signs the user out
      await page.goto("/settings");
      await page.getByRole("button", { name: "Delete account" }).click();
      const dialog = page.getByRole("alertdialog");
      const confirm = dialog.getByRole("button", { name: "Delete permanently" });
      await expect(confirm).toBeDisabled();
      await dialog.getByPlaceholder("Your email").fill(uniqueEmail);
      await confirm.click();

      await page.waitForURL(/\/login/);
      // The session is gone: the app is behind the login again
      await page.goto("/planned");
      await expect(page).toHaveURL(/\/login/);
    });
  });
});
