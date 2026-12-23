import { describe, it, expect } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { buildSortOrderUpdate, escapeLikePattern } from "../drizzle-task.repository";

describe("escapeLikePattern", () => {
  it("zástupné znaky LIKE bere doslova", () => {
    expect(escapeLikePattern("100%")).toBe("100\\%");
    expect(escapeLikePattern("a_b")).toBe("a\\_b");
    expect(escapeLikePattern("c:\\dir")).toBe("c:\\\\dir");
  });

  it("běžný text nechá být", () => {
    expect(escapeLikePattern("nakoupit mléko")).toBe("nakoupit mléko");
  });
});

describe("buildSortOrderUpdate", () => {
  it("složí jeden UPDATE pro všechny řádky, omezený na uživatele", () => {
    const query = new PgDialect().sqlToQuery(
      buildSortOrderUpdate("user-1", [
        { id: "a", sortOrder: 0 },
        { id: "b", sortOrder: 1 },
      ]),
    );

    expect(query.sql).toBe(
      'UPDATE "tasks" SET "sort_order" = v.sort_order ' +
        "FROM (VALUES ($1::text, $2::integer), ($3::text, $4::integer)) AS v(id, sort_order) " +
        'WHERE "tasks"."id" = v.id AND "tasks"."user_id" = $5',
    );
    expect(query.params).toEqual(["a", 0, "b", 1, "user-1"]);
  });
});
