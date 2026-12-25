import { test, expect, type Page } from "./fixtures";
import { addTask, detailPanel, openTaskDetail, taskRow, waitForMutation } from "./helpers";

function stepRow(page: Page, title: string) {
  return detailPanel(page)
    .getByTestId("step-row")
    .filter({ has: page.locator("textarea", { hasText: title }) });
}

async function addStep(page: Page, title: string) {
  const created = waitForMutation(page, "CreateStep");
  const stepInput = detailPanel(page).getByPlaceholder("Add step");
  await stepInput.fill(title);
  await stepInput.press("Enter");
  await expect(stepRow(page, title)).toBeVisible();
  await created;
  return stepRow(page, title);
}

test.describe("Steps CRUD", () => {
  let taskTitle: string;

  test.beforeEach(async ({ page, list: _list }) => {
    taskTitle = `Step test ${Date.now()}`;
    await addTask(page, taskTitle);
    await openTaskDetail(page, taskTitle);
  });

  test("adds a step to a task", async ({ page }) => {
    const stepTitle = `New step ${Date.now()}`;
    await addStep(page, stepTitle);

    // The step input is cleared and the row shows the step counter
    await expect(detailPanel(page).getByPlaceholder("Add step")).toHaveValue("");
    await expect(taskRow(page, taskTitle)).toContainText("0/1");

    // Survives a reload
    await page.reload();
    await expect(stepRow(page, stepTitle)).toBeVisible();
  });

  test("toggles step completion", async ({ page }) => {
    const stepTitle = `Step ${Date.now()}`;
    const row = await addStep(page, stepTitle);
    const checkbox = row.getByRole("checkbox");

    const toggled = waitForMutation(page, "ToggleStepCompleted");
    await checkbox.click();
    await toggled;
    await expect(checkbox).toBeChecked();
    await expect(row.locator("textarea")).toHaveClass(/line-through/);
    await expect(taskRow(page, taskTitle)).toContainText("1/1");

    const untoggled = waitForMutation(page, "ToggleStepCompleted");
    await checkbox.click();
    await untoggled;
    await expect(checkbox).not.toBeChecked();
    await expect(row.locator("textarea")).not.toHaveClass(/line-through/);
    await expect(taskRow(page, taskTitle)).toContainText("0/1");
  });

  test("deletes a step", async ({ page }) => {
    const stepTitle = `Step ${Date.now()}`;
    const row = await addStep(page, stepTitle);

    await row.hover();
    const deleted = waitForMutation(page, "DeleteStep");
    await row.getByTestId("step-delete").click();
    await deleted;

    await expect(row).toHaveCount(0);
    await page.reload();
    await expect(detailPanel(page).getByPlaceholder("Add step")).toBeVisible();
    await expect(stepRow(page, stepTitle)).toHaveCount(0);
  });
});
