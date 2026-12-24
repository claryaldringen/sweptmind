import { test, expect } from "./fixtures";
import { createTaskViaApi, detailPanel, gql, serverTasks, waitForMutation } from "./helpers";

function localDate(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

test.describe("Changes the server refuses", () => {
  // The app's error link logs every GraphQL error it shows as a toast
  test.use({ allowedConsoleErrors: /\[GraphQL error\]/ });

  test("an end time before the start shows a toast and does not stick", async ({ page, list }) => {
    const title = `Range ${Date.now()}`;
    const day = localDate();
    const id = await createTaskViaApi(page, { listId: list.id, title, dueDate: `${day}T10:00` });
    await gql(
      page,
      `mutation ($id: String!, $input: UpdateTaskInput!) { updateTask(id: $id, input: $input) { id } }`,
      { id, input: { dueDateEnd: `${day}T11:00` } },
    );

    await page.goto(`/lists/${list.id}?task=${id}`);
    const panel = detailPanel(page);
    const dueButton = panel.getByRole("button", { name: /^Due / });
    await expect(dueButton).toContainText("10:00");
    await expect(dueButton).toContainText("11:00");

    await dueButton.click();
    const picker = page.getByRole("dialog");
    const endTime = picker.getByPlaceholder("HH:MM").nth(1);
    await expect(endTime).toHaveValue("11:00");

    const rejected = waitForMutation(page, "UpdateTask");
    await endTime.fill("09:00");
    await endTime.press("Enter");
    const body = await (await rejected).json();
    expect(body.errors?.[0]?.extensions).toMatchObject({
      code: "VALIDATION",
      reason: "DUE_DATE_END_BEFORE_START",
    });

    await expect(
      page.getByText("The end of the due date cannot be before its start."),
    ).toBeVisible();

    // The server kept 11:00 – and so must the screen
    const [stored] = await serverTasks(page, list.id);
    expect(stored.dueDateEnd).toBe(`${day}T11:00`);
    await expect(dueButton).toContainText("11:00");
    await expect(dueButton).not.toContainText("09:00");
  });

  test("changing a task that was deleted elsewhere shows a toast", async ({ page, list }) => {
    const title = `Ghost ${Date.now()}`;
    const id = await createTaskViaApi(page, { listId: list.id, title });
    await page.goto(`/lists/${list.id}?task=${id}`);
    const notes = detailPanel(page).getByPlaceholder("Add a note");
    await expect(notes).toBeVisible();

    await gql(page, `mutation ($id: String!) { deleteTask(id: $id) }`, { id });

    const rejected = waitForMutation(page, "UpdateTask");
    await notes.fill("too late");
    await notes.blur();
    await rejected;

    await expect(
      page.getByText("This item no longer exists – it may have been deleted in the meantime."),
    ).toBeVisible();
  });
});
