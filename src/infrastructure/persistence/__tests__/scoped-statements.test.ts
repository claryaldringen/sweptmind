import { describe, it, expect, beforeEach } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig } from "drizzle-orm/pg-core";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db";
import { DrizzleListRepository } from "../drizzle-list.repository";
import { DrizzleStepRepository } from "../drizzle-step.repository";
import { DrizzleConnectionInviteRepository } from "../drizzle-connection-invite.repository";

/** Records the SQL Drizzle would send instead of talking to a database. */
function makeRecordingDb() {
  const queries: { text: string; values: unknown[] }[] = [];
  const pool = {
    query: async (query: { text: string; values?: unknown[] }, values?: unknown[]) => {
      queries.push({ text: query.text, values: values ?? query.values ?? [] });
      return { rows: [], rowCount: 0 };
    },
  };
  const db = drizzle(pool as never, { schema }) as unknown as Database;
  return { db, queries };
}

describe("dotazy omezené na vlastníka", () => {
  let db: Database;
  let queries: { text: string; values: unknown[] }[];

  beforeEach(() => {
    ({ db, queries } = makeRecordingDb());
  });

  it("přeřazení seznamů je jeden UPDATE omezený na uživatele", async () => {
    await new DrizzleListRepository(db).reorder("user-1", [
      { id: "a", sortOrder: 2 },
      { id: "b", sortOrder: 0 },
    ]);

    expect(queries).toHaveLength(1);
    const [{ text, values }] = queries;
    expect(text).toMatch(/^update "lists" set "sort_order" = case when /);
    expect(text).toMatch(
      /where \("lists"\."id" in \(\$\d+, \$\d+\) and "lists"\."user_id" = \$\d+\)$/,
    );
    // (mezi hodnotami je i updated_at, které Drizzle doplňuje samo)
    expect(values.slice(0, 4)).toEqual(["a", 2, "b", 0]);
    expect(values.slice(-3)).toEqual(["a", "b", "user-1"]);
  });

  it("přeřazení kroků je jeden UPDATE omezený na daný úkol", async () => {
    await new DrizzleStepRepository(db).reorder("task-1", [
      { id: "s1", sortOrder: 1 },
      { id: "s2", sortOrder: 0 },
    ]);

    expect(queries).toHaveLength(1);
    const [{ text, values }] = queries;
    expect(text).toMatch(/^update "steps" set "sort_order" = case when /);
    expect(text).toMatch(
      /where \("steps"\."id" in \(\$\d+, \$\d+\) and "steps"\."task_id" = \$\d+\)$/,
    );
    expect(values).toEqual(["s1", 1, "s2", 0, "s1", "s2", "task-1"]);
  });

  it("prázdné přeřazení neposílá nic", async () => {
    await new DrizzleListRepository(db).reorder("user-1", []);
    await new DrizzleStepRepository(db).reorder("task-1", []);
    expect(queries).toHaveLength(0);
  });

  it("hromadné smazání kroků je jeden DELETE omezený na úkoly uživatele", async () => {
    await new DrizzleStepRepository(db).deleteMany(["s1", "s2"], "user-1");

    expect(queries).toHaveLength(1);
    const [{ text, values }] = queries;
    expect(text).toMatch(/^delete from "steps" where /);
    expect(text).toContain(
      '"steps"."task_id" in (select "id" from "tasks" where "tasks"."user_id" = $3)',
    );
    expect(values).toEqual(["s1", "s2", "user-1"]);
  });

  it("přijetí pozvánky je podmíněný UPDATE – jen čekající a neprošlá", async () => {
    await new DrizzleConnectionInviteRepository(db).accept("token-abc", "user-2");

    expect(queries).toHaveLength(1);
    const [{ text }] = queries;
    expect(text).toMatch(/^update "connection_invites" set /);
    expect(text).toContain('"connection_invites"."token" = $');
    expect(text).toContain('"connection_invites"."status" = $');
    expect(text).toContain('"connection_invites"."expires_at" > $');
  });
});

describe("schéma – cílové seznamy uživatele", () => {
  it("odkazují na lists.id a při smazání seznamu se vynulují", () => {
    const foreignKeys = getTableConfig(schema.users).foreignKeys.map((fk) => {
      const ref = fk.reference();
      return {
        column: ref.columns[0].name,
        target: `${getTableConfig(ref.foreignTable).name}.${ref.foreignColumns[0].name}`,
        onDelete: fk.onDelete,
      };
    });

    for (const column of [
      "calendar_target_list_id",
      "google_calendar_target_list_id",
      "sharing_default_list_id",
    ]) {
      expect(foreignKeys).toContainEqual({ column, target: "lists.id", onDelete: "set null" });
    }
  });
});
