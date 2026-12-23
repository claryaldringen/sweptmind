import { describe, it, expect } from "vitest";
import { createTaskSchema, importTaskSchema, updateTaskSchema } from "../graphql-validators";

const LIST_ID = "3f2b1c9e-6c1d-4b8e-9a51-0d6c3e2f7a10";

describe("datumy úkolu ve validátorech", () => {
  it("přijme datum a datum s časem", () => {
    expect(updateTaskSchema.parse({ dueDate: "2026-12-23" }).dueDate).toBe("2026-12-23");
    expect(updateTaskSchema.parse({ dueDate: "2026-12-23T09:00" }).dueDate).toBe(
      "2026-12-23T09:00",
    );
    expect(updateTaskSchema.parse({ dueDateEnd: "2028-02-29T23:59" }).dueDateEnd).toBe(
      "2028-02-29T23:59",
    );
  });

  it("vteřiny zahodí", () => {
    expect(updateTaskSchema.parse({ dueDate: "2026-12-23T09:00:30" }).dueDate).toBe(
      "2026-12-23T09:00",
    );
  });

  it("null a chybějící hodnotu nechá být", () => {
    expect(updateTaskSchema.parse({ dueDate: null }).dueDate).toBeNull();
    expect(updateTaskSchema.parse({}).dueDate).toBeUndefined();
    expect(updateTaskSchema.parse({ reminderAt: null }).reminderAt).toBeNull();
  });

  it.each([
    "2026-99-99garbage",
    "2026-02-31",
    "2026-13-01",
    "2026-00-10",
    "2027-02-29",
    "2026-12-23garbage",
    "2026-12-23T25:00",
    "2026-12-23T09:60",
    "2026-12-23T09:00Z",
    "2026-12-23T09:00+01:00",
    "2026-12-23 09:00",
    "2026-12-23T",
    "23.12.2026",
    "",
  ])("odmítne %s", (value) => {
    expect(updateTaskSchema.safeParse({ dueDate: value }).success).toBe(false);
    expect(updateTaskSchema.safeParse({ dueDateEnd: value }).success).toBe(false);
    expect(updateTaskSchema.safeParse({ reminderAt: value }).success).toBe(false);
    expect(
      createTaskSchema.safeParse({ listId: LIST_ID, title: "Úkol", dueDate: value }).success,
    ).toBe(false);
    expect(importTaskSchema.safeParse({ title: "Úkol", dueDate: value }).success).toBe(false);
  });

  it("připomenutí je vždy jen den – čas se odřízne", () => {
    expect(updateTaskSchema.parse({ reminderAt: "2026-12-23" }).reminderAt).toBe("2026-12-23");
    expect(updateTaskSchema.parse({ reminderAt: "2026-12-23T09:00" }).reminderAt).toBe(
      "2026-12-23",
    );
  });
});
