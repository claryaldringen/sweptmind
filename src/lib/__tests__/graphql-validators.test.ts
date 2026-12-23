import { describe, it, expect } from "vitest";
import {
  bulkTaskUpdateSchema,
  clampLimit,
  clampOffset,
  importTasksSchema,
  reorderTasksSchema,
  searchTasksSchema,
  taskIdsSchema,
  updateTaskSchema,
  MAX_BULK_TASKS,
  MAX_IMPORT_TASKS,
  MAX_REORDER_TASKS,
  MAX_SEARCH_QUERY_LENGTH,
} from "../graphql-validators";

const LIST_ID = "3f2c1d7e-8a4b-4c6d-9e1f-2a3b4c5d6e7f";

describe("hromadné vstupy úkolů", () => {
  it("hromadná úprava rozliší vynechané pole od výslovného null", () => {
    expect(bulkTaskUpdateSchema.parse({ dueDate: null })).toEqual({ dueDate: null });
    expect(bulkTaskUpdateSchema.parse({ listId: LIST_ID })).toEqual({ listId: LIST_ID });
  });

  it("hromadná úprava odmítne neplatné hodnoty", () => {
    expect(() => bulkTaskUpdateSchema.parse({ dueDate: "zítra" })).toThrow();
    expect(() => bulkTaskUpdateSchema.parse({ listId: "not-a-uuid" })).toThrow();
    expect(() => bulkTaskUpdateSchema.parse({ deviceContext: "tablet" })).toThrow();
    expect(() => bulkTaskUpdateSchema.parse({ recurrence: "x".repeat(501) })).toThrow();
  });

  it("seznamy id, pořadí a importu mají strop", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`);
    expect(taskIdsSchema.parse(ids(MAX_BULK_TASKS))).toHaveLength(MAX_BULK_TASKS);
    expect(() => taskIdsSchema.parse(ids(MAX_BULK_TASKS + 1))).toThrow();

    const order = (n: number) => ids(n).map((id, sortOrder) => ({ id, sortOrder }));
    expect(reorderTasksSchema.parse(order(MAX_REORDER_TASKS))).toHaveLength(MAX_REORDER_TASKS);
    expect(() => reorderTasksSchema.parse(order(MAX_REORDER_TASKS + 1))).toThrow();
    expect(() => reorderTasksSchema.parse([{ id: "a", sortOrder: 1.5 }])).toThrow();

    const tasks = (n: number) => ids(n).map((title) => ({ title }));
    expect(importTasksSchema.parse(tasks(MAX_IMPORT_TASKS))).toHaveLength(MAX_IMPORT_TASKS);
    expect(() => importTasksSchema.parse(tasks(MAX_IMPORT_TASKS + 1))).toThrow();
  });

  it("hledaný text má omezenou délku", () => {
    expect(searchTasksSchema.parse({ query: "mléko" }).query).toBe("mléko");
    expect(() =>
      searchTasksSchema.parse({ query: "x".repeat(MAX_SEARCH_QUERY_LENGTH + 1) }),
    ).toThrow();
  });

  it("velikost stránky drží v mezích", () => {
    expect(clampLimit(undefined, 200, 1000)).toBe(200);
    expect(clampLimit(50, 200, 1000)).toBe(50);
    expect(clampLimit(1_000_000, 200, 1000)).toBe(1000);
    expect(clampLimit(0, 200, 1000)).toBe(200);
    expect(clampLimit(-5, 200, 1000)).toBe(200);
    expect(clampOffset(-1)).toBe(0);
    expect(clampOffset(null)).toBe(0);
    expect(clampOffset(30)).toBe(30);
  });
});

describe("pravidlo dokončení sdíleného úkolu", () => {
  it("přijme hodnoty, které posílá UI, a null pro zrušení", () => {
    expect(
      updateTaskSchema.parse({
        shareCompletionMode: "all",
        shareCompletionAction: "move",
        shareCompletionListId: LIST_ID,
      }),
    ).toEqual({
      shareCompletionMode: "all",
      shareCompletionAction: "move",
      shareCompletionListId: LIST_ID,
    });
    expect(updateTaskSchema.parse({ shareCompletionMode: null })).toEqual({
      shareCompletionMode: null,
    });
  });

  it("odmítne neznámý režim nebo akci", () => {
    expect(() => updateTaskSchema.parse({ shareCompletionMode: "none" })).toThrow();
    expect(() => updateTaskSchema.parse({ shareCompletionAction: "delete" })).toThrow();
  });
});
