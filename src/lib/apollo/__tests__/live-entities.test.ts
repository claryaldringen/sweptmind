import { describe, expect, it, vi } from "vitest";
import { gql, InMemoryCache } from "@apollo/client";
import { createLiveEntityList } from "../live-entities";
import { ensureInActiveTasks, writeOptimisticFields } from "../optimistic-fields";

const TASK_FIELDS = gql`
  fragment TaskFields on Task {
    id
    title
    notes
    isCompleted
    steps {
      id
      title
    }
    tags {
      id
      name
    }
  }
`;

const GET_COMPLETED = gql`
  ${TASK_FIELDS}
  query GetCompleted($limit: Int!, $offset: Int) {
    completedTasks(limit: $limit, offset: $offset) {
      tasks {
        ...TaskFields
      }
      hasMore
    }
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

const CACHED_TASK = gql`
  ${TASK_FIELDS}
  query CachedTask {
    ...TaskFields
  }
`;

const UPDATE_RESULT = gql`
  query UpdateResult {
    updateTask {
      id
      title
    }
  }
`;

interface Task {
  __typename: "Task";
  id: string;
  title: string;
  notes: string | null;
  isCompleted: boolean;
  steps: { __typename: "Step"; id: string; title: string }[];
  tags: { __typename: "Tag"; id: string; name: string }[];
}

function task(id: string, overrides: Partial<Task> = {}): Task {
  return {
    __typename: "Task",
    id,
    title: `Task ${id}`,
    notes: null,
    isCompleted: true,
    steps: [],
    tags: [],
    ...overrides,
  };
}

/** A cache holding a page of completed tasks, as the network-only page query leaves it. */
function setup(tasks: Task[]) {
  const cache = new InMemoryCache();
  cache.writeQuery({
    query: GET_COMPLETED,
    variables: { limit: 10, offset: 0 },
    data: { completedTasks: { __typename: "CompletedTasks", tasks, hasMore: false } },
  });
  const list = createLiveEntityList<Task>(cache, "Task", CACHED_TASK, tasks);
  return { cache, list };
}

function titles(list: { getSnapshot(): readonly Task[] }) {
  return list.getSnapshot().map((t) => t.title);
}

describe("createLiveEntityList", () => {
  it("returns the loaded entities in the loaded order", () => {
    const { list } = setup([task("2"), task("1")]);

    expect(list.getSnapshot()).toEqual([task("2"), task("1")]);
  });

  it("shows a mutation result written to the cache", () => {
    const { cache, list } = setup([task("1"), task("2")]);

    cache.writeQuery({
      query: UPDATE_RESULT,
      data: { updateTask: { __typename: "Task", id: "1", title: "Renamed" } },
    });

    expect(titles(list)).toEqual(["Renamed", "Task 2"]);
  });

  it("shows an optimistic response, and the previous value once it is rolled back", () => {
    const { cache, list } = setup([task("1")]);

    cache.recordOptimisticTransaction((c) => {
      c.writeQuery({
        query: UPDATE_RESULT,
        data: { updateTask: { __typename: "Task", id: "1", title: "Offline rename" } },
      });
    }, "mutation-1");
    expect(titles(list)).toEqual(["Offline rename"]);

    cache.removeOptimistic("mutation-1");
    expect(titles(list)).toEqual(["Task 1"]);
  });

  it("shows fields written directly (notes) and their revert", () => {
    const { cache, list } = setup([task("1")]);

    const revert = writeOptimisticFields(cache, "Task:1", { notes: "A note" });
    expect(list.getSnapshot()[0].notes).toBe("A note");

    revert();
    expect(list.getSnapshot()[0].notes).toBeNull();
  });

  it("shows changes of nested entities – steps and tags", () => {
    const { cache, list } = setup([
      task("1", { steps: [{ __typename: "Step", id: "s1", title: "Step" }] }),
    ]);

    cache.modify({ id: "Step:s1", fields: { title: () => "Step renamed" } });
    cache.modify({
      id: "Task:1",
      fields: {
        tags: (existing) => [
          ...(existing as readonly unknown[]),
          cache.writeFragment({
            data: { __typename: "Tag", id: "t1", name: "home" },
            fragment: gql`
              fragment NewTag on Tag {
                id
                name
              }
            `,
          }),
        ],
      },
    });

    const [live] = list.getSnapshot();
    expect(live.steps.map((s) => s.title)).toEqual(["Step renamed"]);
    expect(live.tags.map((t) => t.name)).toEqual(["home"]);
  });

  it("drops an entity evicted from the cache (deleted task)", () => {
    const { cache, list } = setup([task("1"), task("2")]);

    cache.evict({ id: "Task:1" });

    expect(titles(list)).toEqual(["Task 2"]);
  });

  it("drops an evicted entity even after the cache is garbage-collected", () => {
    const { cache, list } = setup([task("1"), task("2")]);

    cache.evict({ id: "Task:1" });
    cache.gc();

    expect(titles(list)).toEqual(["Task 2"]);
  });

  it("keeps the entities through a garbage collection (they hang on the loaded page)", () => {
    const { cache, list } = setup([task("1"), task("2")]);

    cache.gc();

    expect(titles(list)).toEqual(["Task 1", "Task 2"]);
  });

  it("shows a task un-completed from the page as not completed, and it joins the active set", () => {
    const { cache, list } = setup([task("1")]);
    cache.writeQuery({ query: GET_ACTIVE, data: { activeTasks: [] } });

    cache.modify({ id: "Task:1", fields: { isCompleted: () => false } });
    ensureInActiveTasks(cache, "1", { fragment: TASK_FIELDS, fragmentName: "TaskFields" });

    expect(list.getSnapshot()[0].isCompleted).toBe(false);
    const active = cache.readQuery<{ activeTasks: Task[] }>({ query: GET_ACTIVE });
    expect(active?.activeTasks.map((t) => t.id)).toEqual(["1"]);
  });

  it("keeps the loaded form of an entity the cache holds only partly", () => {
    const { cache, list } = setup([task("1"), task("2")]);

    // A field the fragment needs is gone, the entity itself is still there
    cache.modify({ id: "Task:1", fields: { notes: (_, { DELETE }) => DELETE } });

    expect(list.getSnapshot()).toEqual([task("1"), task("2")]);
  });

  it("returns the same array while nothing changed, and the same objects for untouched entities", () => {
    const { cache, list } = setup([task("1"), task("2")]);

    const first = list.getSnapshot();
    expect(list.getSnapshot()).toBe(first);

    cache.modify({ id: "Task:1", fields: { title: () => "Renamed" } });
    const second = list.getSnapshot();
    expect(second).not.toBe(first);
    expect(second[1]).toBe(first[1]);
    expect(list.getSnapshot()).toBe(second);
  });

  it("notifies the subscriber when a listed entity changes, until it unsubscribes", () => {
    const { cache, list } = setup([task("1")]);
    const onChange = vi.fn();
    const unsubscribe = list.subscribe(onChange);

    cache.modify({ id: "Task:1", fields: { title: () => "Renamed" } });
    expect(onChange).toHaveBeenCalled();

    onChange.mockClear();
    cache.recordOptimisticTransaction((c) => {
      c.modify({ id: "Task:1", fields: { title: () => "Optimistic" } });
    }, "mutation-1");
    expect(onChange).toHaveBeenCalled();

    onChange.mockClear();
    cache.evict({ id: "Task:1" });
    expect(onChange).toHaveBeenCalled();

    unsubscribe();
    onChange.mockClear();
    cache.writeQuery({
      query: UPDATE_RESULT,
      data: { updateTask: { __typename: "Task", id: "1", title: "Later" } },
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not notify for changes of entities outside the list", () => {
    const { cache, list } = setup([task("1")]);
    cache.writeQuery({ query: GET_ACTIVE, data: { activeTasks: [task("9")] } });
    const onChange = vi.fn();
    list.subscribe(onChange);
    // The first broadcast after subscribing reports the current state once
    cache.modify({ id: "Task:1", fields: { title: () => "Renamed" } });
    onChange.mockClear();

    cache.modify({ id: "Task:9", fields: { title: () => "Other" } });

    expect(onChange).not.toHaveBeenCalled();
  });

  it("is empty for an empty list", () => {
    const { list } = setup([]);

    expect(list.getSnapshot()).toEqual([]);
    expect(list.getSnapshot()).toBe(list.getSnapshot());
  });
});
