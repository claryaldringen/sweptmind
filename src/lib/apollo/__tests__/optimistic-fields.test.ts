import { describe, expect, it } from "vitest";
import { gql, InMemoryCache } from "@apollo/client";
import { ensureInActiveTasks, writeOptimisticFields } from "../optimistic-fields";

const TASK_FIELDS = gql`
  fragment TaskFields on Task {
    id
    title
    dueDateEnd
    isCompleted
  }
`;

const GET_ACTIVE = gql`
  ${TASK_FIELDS}
  query GetActive {
    activeTasks {
      ...TaskFields
    }
  }
`;

const FRAGMENT = { fragment: TASK_FIELDS, fragmentName: "TaskFields" };

function task(id: string, overrides: Record<string, unknown> = {}) {
  return {
    __typename: "Task",
    id,
    title: `Task ${id}`,
    dueDateEnd: null,
    isCompleted: false,
    ...overrides,
  };
}

function cacheWith(tasks: ReturnType<typeof task>[]) {
  const cache = new InMemoryCache();
  cache.writeQuery({ query: GET_ACTIVE, data: { activeTasks: tasks } });
  return cache;
}

function readTask(cache: InMemoryCache, id: string) {
  return cache.readFragment<ReturnType<typeof task>>({ id: `Task:${id}`, ...FRAGMENT });
}

describe("writeOptimisticFields", () => {
  it("writes the values at once", () => {
    const cache = cacheWith([task("1", { dueDateEnd: "2026-01-01T11:00" })]);

    writeOptimisticFields(cache, "Task:1", { dueDateEnd: "2026-01-01T09:00" });

    expect(readTask(cache, "1")?.dueDateEnd).toBe("2026-01-01T09:00");
  });

  it("puts the previous values back when the change is refused", () => {
    const cache = cacheWith([task("1", { dueDateEnd: "2026-01-01T11:00", title: "Old" })]);

    const revert = writeOptimisticFields(cache, "Task:1", {
      dueDateEnd: "2026-01-01T09:00",
      title: "New",
    });
    revert();

    expect(readTask(cache, "1")).toMatchObject({ dueDateEnd: "2026-01-01T11:00", title: "Old" });
  });

  it("restores a previous null", () => {
    const cache = cacheWith([task("1")]);

    const revert = writeOptimisticFields(cache, "Task:1", { dueDateEnd: "2026-01-01" });
    revert();

    expect(readTask(cache, "1")?.dueDateEnd).toBeNull();
  });

  it("leaves a field that something else changed in the meantime", () => {
    const cache = cacheWith([task("1", { title: "Old" })]);

    const revert = writeOptimisticFields(cache, "Task:1", { title: "Mine" });
    cache.modify({ id: "Task:1", fields: { title: () => "From the server" } });
    revert();

    expect(readTask(cache, "1")?.title).toBe("From the server");
  });

  it("does not invent fields the entity does not have", () => {
    const cache = cacheWith([task("1")]);

    const revert = writeOptimisticFields(cache, "Task:1", { notes: "x" });
    revert();

    expect(cache.extract()["Task:1"]).not.toHaveProperty("notes");
  });
});

describe("ensureInActiveTasks", () => {
  it("adds a task that is known to the cache but not active", () => {
    const cache = cacheWith([task("1")]);
    cache.writeFragment({ id: "Task:2", ...FRAGMENT, data: task("2") });

    ensureInActiveTasks(cache, "2", FRAGMENT);

    const data = cache.readQuery<{ activeTasks: { id: string }[] }>({ query: GET_ACTIVE });
    expect(data?.activeTasks.map((t) => t.id)).toEqual(["1", "2"]);
  });

  it("does not add a task twice", () => {
    const cache = cacheWith([task("1")]);

    ensureInActiveTasks(cache, "1", FRAGMENT);

    const data = cache.readQuery<{ activeTasks: { id: string }[] }>({ query: GET_ACTIVE });
    expect(data?.activeTasks.map((t) => t.id)).toEqual(["1"]);
  });

  it("skips a task the cache knows only partly – the query must stay readable", () => {
    const cache = cacheWith([task("1")]);
    cache.modify({ id: "Task:2", fields: {} });
    cache.writeFragment({
      id: "Task:2",
      fragment: gql`
        fragment Partial on Task {
          id
          isCompleted
        }
      `,
      data: { __typename: "Task", id: "2", isCompleted: false },
    });

    ensureInActiveTasks(cache, "2", FRAGMENT);

    const data = cache.readQuery<{ activeTasks: { id: string }[] }>({ query: GET_ACTIVE });
    expect(data?.activeTasks.map((t) => t.id)).toEqual(["1"]);
  });

  it("skips a task the cache has never seen", () => {
    const cache = cacheWith([task("1")]);

    ensureInActiveTasks(cache, "404", FRAGMENT);

    const data = cache.readQuery<{ activeTasks: { id: string }[] }>({ query: GET_ACTIVE });
    expect(data?.activeTasks.map((t) => t.id)).toEqual(["1"]);
  });
});
