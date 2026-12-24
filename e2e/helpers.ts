import { expect, type Locator, type Page, type Response } from "@playwright/test";

/**
 * Talks to the GraphQL API directly with the page's session cookie – for arranging
 * test data and for asserting what the server really stored (not what the cache shows).
 */
export async function gql<T = Record<string, unknown>>(
  page: Page,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const response = await page.request.post("/api/graphql", {
    data: { query, variables },
    headers: { "content-type": "application/json" },
  });
  const body = (await response.json()) as { data?: T; errors?: { message: string }[] };
  if (body.errors?.length) {
    throw new Error(`GraphQL: ${body.errors.map((e) => e.message).join("; ")}`);
  }
  return body.data as T;
}

export async function createList(page: Page, name: string): Promise<string> {
  const data = await gql<{ createList: { id: string } }>(
    page,
    `mutation ($input: CreateListInput!) { createList(input: $input) { id } }`,
    { input: { name } },
  );
  return data.createList.id;
}

export async function deleteList(page: Page, id: string): Promise<void> {
  await gql(page, `mutation ($id: String!) { deleteList(id: $id) }`, { id });
}

export interface ServerTask {
  id: string;
  title: string;
  isCompleted: boolean;
  dueDate: string | null;
  dueDateEnd: string | null;
  recurrence: string | null;
  sortOrder: number;
  notes: string | null;
}

/** The tasks of a list as the server has them, in list order. */
export async function serverTasks(page: Page, listId: string): Promise<ServerTask[]> {
  const data = await gql<{ list: { tasks: ServerTask[] } | null }>(
    page,
    `query ($id: String!) {
      list(id: $id) {
        tasks { id title isCompleted dueDate dueDateEnd recurrence sortOrder notes }
      }
    }`,
    { id: listId },
  );
  return [...(data.list?.tasks ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
}

export async function createTaskViaApi(
  page: Page,
  input: { listId: string; title: string; dueDate?: string; recurrence?: string },
): Promise<string> {
  const { recurrence, ...createInput } = input;
  const data = await gql<{ createTask: { id: string } }>(
    page,
    `mutation ($input: CreateTaskInput!) { createTask(input: $input) { id } }`,
    { input: createInput },
  );
  const id = data.createTask.id;
  if (recurrence) {
    await gql(
      page,
      `mutation ($id: String!, $input: UpdateTaskInput!) { updateTask(id: $id, input: $input) { id } }`,
      { id, input: { recurrence } },
    );
  }
  return id;
}

/**
 * A task row by its title. The title is plain text, except in the selected row on
 * desktop, where it is an inline `<input>` – the locator covers both.
 */
export function taskRow(page: Page, title: string): Locator {
  const titleNode = page
    .getByText(title, { exact: true })
    .or(page.locator(`input[value=${JSON.stringify(title)}]`));
  return page.getByTestId("task-row").filter({ has: titleNode });
}

/** Titles of the rows currently rendered, top to bottom. */
export async function visibleTaskTitles(page: Page): Promise<string[]> {
  return page.getByTestId("task-row").evaluateAll((rows) =>
    rows.map((row) => {
      const input = row.querySelector<HTMLInputElement>("input:not([type])");
      if (input) return input.value;
      return row.querySelector("span.text-sm")?.textContent ?? "";
    }),
  );
}

export function detailPanel(page: Page): Locator {
  return page.getByTestId("task-detail-panel");
}

/** Resolves with the response of the next GraphQL mutation of the given operation name. */
export function waitForMutation(page: Page, operationName: string): Promise<Response> {
  return page.waitForResponse((response) => {
    const request = response.request();
    if (!response.url().includes("/api/graphql") || request.method() !== "POST") return false;
    try {
      const body = request.postDataJSON() as { operationName?: string; query?: string };
      return (
        body?.operationName === operationName ||
        new RegExp(`mutation\\s+${operationName}\\b`).test(body?.query ?? "")
      );
    } catch {
      return false;
    }
  });
}

/** Types a title into "Add task", submits it and waits until the server has stored it. */
export async function addTask(page: Page, title: string): Promise<Locator> {
  const saved = waitForMutation(page, "CreateTask");
  const input = page.getByPlaceholder("Add task");
  await input.fill(title);
  await input.press("Enter");
  const row = taskRow(page, title);
  await expect(row).toBeVisible();
  const response = await saved;
  const body = (await response.json()) as { errors?: unknown };
  expect(body.errors, "createTask must succeed").toBeUndefined();
  return row;
}

/** Clicks a task row and waits for its detail panel. */
export async function openTaskDetail(page: Page, title: string): Promise<Locator> {
  await taskRow(page, title).click();
  await expect(page).toHaveURL(/[?&]task=/);
  const panel = detailPanel(page);
  await expect(panel.getByPlaceholder("Add a note")).toBeVisible();
  return panel;
}

/**
 * Picks a preset ("Today", "Tomorrow") in the due date picker of the open detail panel and
 * closes the picker – it stays open after a preset so that an end date can be added.
 */
export async function pickDueDate(page: Page, preset: "Today" | "Tomorrow"): Promise<void> {
  await detailPanel(page)
    .getByRole("button", { name: /^(Add due date|Due )/ })
    .click();
  const picker = page.getByRole("dialog");
  const updated = waitForMutation(page, "UpdateTask");
  await picker.getByRole("button", { name: preset, exact: true }).click();
  await updated;
  await picker.getByRole("button", { name: "Done", exact: true }).click();
  await expect(picker).toHaveCount(0);
}

/** Default list of the test user ("Tasks"), via the /tasks redirect. */
export async function gotoDefaultList(page: Page): Promise<void> {
  await page.goto("/tasks");
  await page.waitForURL("**/lists/**");
  await expect(page.getByPlaceholder("Add task")).toBeVisible();
}
