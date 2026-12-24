// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import type { Task } from "../types";

// ---- A tiny URL: router.push/replace update it, useSearchParams follows ----

let search = "";
const urlListeners = new Set<() => void>();
function setSearch(next: string) {
  search = next.replace(/^\?/, "");
  for (const listener of urlListeners) listener();
}
const router = {
  push: vi.fn((url: string) => setSearch(url)),
  replace: vi.fn((url: string) => setSearch(url)),
};
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => {
    const value = useSyncExternalStore(
      (listener) => {
        urlListeners.add(listener);
        return () => urlListeners.delete(listener);
      },
      () => search,
    );
    return new URLSearchParams(value);
  },
}));

// ---- Apollo: every mutation is a spy, found by its operation name ----

const mutations = new Map<string, ReturnType<typeof vi.fn>>();
function mutation(name: string) {
  if (!mutations.has(name)) mutations.set(name, vi.fn().mockResolvedValue({ data: {} }));
  return mutations.get(name)!;
}
const cache = {
  readQuery: vi.fn().mockReturnValue(null),
  writeQuery: vi.fn(),
  evict: vi.fn(),
  gc: vi.fn(),
  identify: vi.fn((o: { id: string }) => `Task:${o.id}`),
  modify: vi.fn(),
};
const apolloClient = { cache, query: vi.fn().mockResolvedValue({ data: null }) };
const useMutationSpy = vi.fn();
vi.mock("@apollo/client/react", () => ({
  useMutation: (doc: { definitions: { name?: { value: string } }[] }) => {
    useMutationSpy();
    return [mutation(doc.definitions[0].name?.value ?? "?")];
  },
  useApolloClient: () => apolloClient,
  useQuery: () => ({
    data: { me: { id: "u", isPremium: true, aiEnabled: true } },
    refetch: vi.fn(),
  }),
}));

// ---- App data and position: replaceable, so a test can simulate "something changed" ----

const appData = {
  lists: [
    { id: "l1", name: "Inbox", deviceContext: null },
    { id: "l2", name: "Projekty", deviceContext: null },
  ] as { id: string; name: string; deviceContext: string | null }[],
  conflictingTaskIds: new Set<string>(),
  allTasks: [] as Task[],
  locations: [],
  loading: false,
};
let nearby = { isNearby: (_lat: number, _lon: number, _r?: number) => false };
const dataListeners = new Set<() => void>();
let dataVersion = 0;
function changeData(change: () => void) {
  act(() => {
    change();
    dataVersion++;
    for (const listener of dataListeners) listener();
  });
}
function useDataVersion() {
  return useSyncExternalStore(
    (listener) => {
      dataListeners.add(listener);
      return () => dataListeners.delete(listener);
    },
    () => dataVersion,
  );
}
vi.mock("@/components/providers/app-data-provider", () => ({
  GET_APP_DATA: {},
  APP_TASK_FIELDS: {},
  useAppData: () => {
    useDataVersion();
    return appData;
  },
  useLists: () => {
    useDataVersion();
    return { lists: appData.lists };
  },
}));
vi.mock("@/components/providers/nearby-provider", () => ({
  useNearby: () => {
    useDataVersion();
    return nearby;
  },
}));

// ---- The delete dialog: just enough to see which task it is about and confirm ----

vi.mock("../delete-task-dialog", () => ({
  DeleteTaskDialog: (props: {
    open: boolean;
    taskIds: string[];
    onOpenChange: (open: boolean) => void;
    onConfirm: (deleteFromCalendar: boolean) => void;
  }) =>
    props.open ? (
      <div data-testid="delete-dialog" data-ids={props.taskIds.join(",")}>
        <button
          onClick={() => {
            props.onOpenChange(false);
            props.onConfirm(false);
          }}
        >
          confirm-delete
        </button>
      </div>
    ) : null,
  useBulkDeleteWithCalendarChoice: () => ({ requestDelete: vi.fn(), dialog: null }),
}));

// ---- Render counter: formatDueDate runs once per render of a row with a due date ----

const rowRenders = new Map<string, number>();
vi.mock("@/lib/format-task-date", () => ({
  formatDueDate: (dueDate: string) => {
    rowRenders.set(dueDate, (rowRenders.get(dueDate) ?? 0) + 1);
    return dueDate;
  },
  formatTaskDate: (date: string) => date,
}));

import { TaskItem } from "../task-item";
import { TaskListScope } from "../task-list-scope";
import { SortableTaskList } from "../sortable-task-list";
import { TaskList } from "../task-list";

vi.mock("@/hooks/use-task-analysis", () => ({ useTaskAnalysis: () => null }));

/** Each task has its own due date, which doubles as its key in the render counter. */
function makeTask(n: number, overrides: Partial<Task> = {}): Task {
  return {
    id: `t${n}`,
    title: `Task ${n}`,
    isCompleted: false,
    dueDate: `2020-01-${String(n).padStart(2, "0")}`,
    reminderAt: null,
    list: { id: "l1", name: "Inbox" },
    ...overrides,
  };
}
const rendersOf = (n: number) => rowRenders.get(`2020-01-${String(n).padStart(2, "0")}`) ?? 0;
/** The row of task n — its title is a span, or an input while it is edited in place. */
const rowOf = (n: number) =>
  (
    screen.queryByText(`Task ${n}`, { selector: "span" }) ?? screen.getByDisplayValue(`Task ${n}`)
  ).closest("div.group") as HTMLElement;
/** Highlighted as open/selected (not to be confused with the hover:bg-accent every row has). */
const isHighlighted = (n: number) => /(^|\s)bg-accent(\/50)?(\s|$)/.test(rowOf(n).className);

const tasks = [1, 2, 3, 4, 5].map((n) => makeTask(n));
const taskIds = tasks.map((t) => t.id);

function renderRows(analyzingId: string | null = null) {
  return render(
    <TaskListScope taskIds={taskIds}>
      {tasks.map((task) => (
        <TaskItem key={task.id} task={task} isAnalyzing={analyzingId === task.id} />
      ))}
    </TaskListScope>,
  );
}

beforeEach(() => {
  search = "";
  rowRenders.clear();
  mutations.clear();
  useMutationSpy.mockClear();
  router.push.mockClear();
  router.replace.mockClear();
  cache.modify.mockClear();
  cache.evict.mockClear();
  appData.conflictingTaskIds = new Set();
  appData.lists = [
    { id: "l1", name: "Inbox", deviceContext: null },
    { id: "l2", name: "Projekty", deviceContext: null },
  ];
  nearby = { isNearby: () => false };
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi.fn().mockReturnValue({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("řádky úkolů – co se překresluje", () => {
  it("každý řádek se na začátku vykreslí jednou a mutace existují jednou na seznam", () => {
    renderRows();

    for (const n of [1, 2, 3, 4, 5]) expect(rendersOf(n)).toBe(1);
    // 7 in TaskRowsProvider + 1 in TaskSelectionProvider — not 8 per row
    expect(useMutationSpy.mock.calls.length).toBeLessThanOrEqual(8 * 3);
    expect(useMutationSpy.mock.calls.length).toBeLessThan(8 * tasks.length);
  });

  it("klik na úkol překreslí jen ten úkol, další klik jen starý a nový", () => {
    renderRows();
    rowRenders.clear();

    fireEvent.click(rowOf(2));

    expect(search).toBe("task=t2");
    expect(rendersOf(2)).toBeGreaterThan(0);
    for (const n of [1, 3, 4, 5]) expect(rendersOf(n)).toBe(0);

    rowRenders.clear();
    fireEvent.click(rowOf(4));

    expect(search).toBe("task=t4");
    expect(rendersOf(2)).toBeGreaterThan(0);
    expect(rendersOf(4)).toBeGreaterThan(0);
    for (const n of [1, 3, 5]) expect(rendersOf(n)).toBe(0);
  });

  it("změna dat, která se řádků netýká, nepřekreslí žádný", () => {
    renderRows();
    rowRenders.clear();

    // What every edit of any task does: new identities, same content
    changeData(() => {
      appData.conflictingTaskIds = new Set();
      appData.lists = appData.lists.map((l) => ({ ...l }));
      nearby = { isNearby: () => false };
    });

    for (const n of [1, 2, 3, 4, 5]) expect(rendersOf(n)).toBe(0);
  });

  it("nový konflikt překreslí jen úkol v konfliktu", () => {
    renderRows();
    rowRenders.clear();

    changeData(() => {
      appData.conflictingTaskIds = new Set(["t3"]);
    });

    expect(rendersOf(3)).toBe(1);
    expect(rowOf(3).className).toContain("bg-red-50");
    for (const n of [1, 2, 4, 5]) expect(rendersOf(n)).toBe(0);
  });

  it("změna polohy překreslí jen úkoly, kterým se změnilo „poblíž“", () => {
    const located = makeTask(6, {
      location: { id: "loc", name: "Doma", latitude: 50, longitude: 14, radius: 1 },
    });
    render(
      <TaskListScope taskIds={[...taskIds, located.id]}>
        {[...tasks, located].map((task) => (
          <TaskItem key={task.id} task={task} />
        ))}
      </TaskListScope>,
    );
    rowRenders.clear();

    changeData(() => {
      nearby = { isNearby: (lat) => lat === 50 };
    });

    expect(rendersOf(6)).toBe(1);
    expect(rowOf(6).className).toContain("bg-emerald-50");
    for (const n of [1, 2, 3, 4, 5]) expect(rendersOf(n)).toBe(0);
  });

  it("příznak analýzy překreslí jen analyzovaný úkol", () => {
    const view = renderRows(null);
    rowRenders.clear();

    view.rerender(
      <TaskListScope taskIds={taskIds}>
        {tasks.map((task) => (
          <TaskItem key={task.id} task={task} isAnalyzing={task.id === "t3"} />
        ))}
      </TaskListScope>,
    );

    expect(rendersOf(3)).toBe(1);
    for (const n of [1, 2, 4, 5]) expect(rendersOf(n)).toBe(0);
    expect(rowOf(3).querySelector("svg.lucide-lightbulb")).not.toBeNull();
  });
});

describe("řádky úkolů – chování", () => {
  it("klik vybere úkol, otevře detail a zvýrazní řádek", () => {
    search = "ai=1";
    renderRows();

    fireEvent.click(rowOf(2));

    expect(router.push).toHaveBeenCalledWith("?task=t2", { scroll: false });
    expect(isHighlighted(2)).toBe(true);
    expect(isHighlighted(1)).toBe(false);
  });

  it("úkol otevřený v detailu má na desktopu název k editaci a změnu uloží", () => {
    renderRows();
    fireEvent.click(rowOf(2));

    const input = screen.getByDisplayValue("Task 2");
    fireEvent.change(input, { target: { value: "Přejmenováno" } });
    fireEvent.blur(input);

    expect(mutation("UpdateTask")).toHaveBeenCalledWith({
      variables: { id: "t2", input: { title: "Přejmenováno" } },
    });
  });

  it("cmd+klik přidává do výběru a zavře detail; při výběru 2+ se název needituje", () => {
    renderRows();
    fireEvent.click(rowOf(1));
    expect(search).toBe("task=t1");

    fireEvent.click(rowOf(3), { metaKey: true });

    expect(search).toBe("");
    expect(router.replace).toHaveBeenCalledWith("?", { scroll: false });
    expect(isHighlighted(1)).toBe(true);
    expect(isHighlighted(3)).toBe(true);
    expect(isHighlighted(2)).toBe(false);
    expect(screen.queryByDisplayValue("Task 1")).toBeNull();
  });

  it("shift+klik vybere rozsah od kotvy", () => {
    renderRows();
    fireEvent.click(rowOf(2));
    fireEvent.click(rowOf(4), { shiftKey: true });

    for (const n of [2, 3, 4]) expect(isHighlighted(n)).toBe(true);
    for (const n of [1, 5]) expect(isHighlighted(n)).toBe(false);
  });

  it("zaškrtnutí nejdřív ukáže fajfku, pak řádek zmizí a až potom se úkol splní", () => {
    vi.useFakeTimers();
    renderRows();
    const checkbox = rowOf(2).querySelector('[data-slot="checkbox"]') as HTMLElement;

    fireEvent.click(checkbox);

    expect(checkbox.getAttribute("data-state")).toBe("checked");
    expect(mutation("ToggleTaskCompleted")).not.toHaveBeenCalled();
    // The click on the checkbox must not open the detail panel
    expect(router.push).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(400));
    expect(rowOf(2).className).toContain("opacity-0");
    expect(mutation("ToggleTaskCompleted")).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(500));
    expect(mutation("ToggleTaskCompleted")).toHaveBeenCalledTimes(1);
    expect(mutation("ToggleTaskCompleted").mock.calls[0][0]).toMatchObject({
      variables: { id: "t2" },
      optimisticResponse: { toggleTaskCompleted: { id: "t2", isCompleted: true } },
    });
  });

  it("odškrtnutí splněného úkolu proběhne hned", () => {
    const done = makeTask(7, { isCompleted: true });
    render(
      <TaskListScope taskIds={[done.id]}>
        <TaskItem task={done} />
      </TaskListScope>,
    );

    fireEvent.click(rowOf(7).querySelector('[data-slot="checkbox"]') as HTMLElement);

    expect(mutation("ToggleTaskCompleted").mock.calls[0][0]).toMatchObject({
      variables: { id: "t7" },
      optimisticResponse: { toggleTaskCompleted: { isCompleted: false, completedAt: null } },
    });
  });

  it("koš otevře jeden sdílený dialog pro daný úkol; potvrzení úkol smaže a zavře jeho detail", () => {
    renderRows();
    fireEvent.click(rowOf(3));
    expect(search).toBe("task=t3");
    router.push.mockClear();

    fireEvent.click(rowOf(3).querySelector('button[aria-label="common.deleteConfirmAction"]')!);

    expect(screen.getAllByTestId("delete-dialog")).toHaveLength(1);
    expect(screen.getByTestId("delete-dialog").getAttribute("data-ids")).toBe("t3");
    // Opening the dialog is not a click on the row
    expect(router.push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("confirm-delete"));

    expect(mutation("DeleteTask").mock.calls[0][0]).toMatchObject({
      variables: { id: "t3", deleteFromCalendar: false },
    });
    expect(search).toBe("");
    expect(screen.queryByTestId("delete-dialog")).toBeNull();
  });

  it("obsah kontextového menu vznikne až po otevření a nabídne přesun do seznamů", () => {
    renderRows();
    expect(screen.queryByText("tasks.moveTo")).toBeNull();
    expect(screen.queryByText("Projekty")).toBeNull();

    fireEvent.contextMenu(rowOf(2));

    expect(screen.getByText("tasks.moveTo")).toBeTruthy();
    expect(screen.getByText("tasks.convertToList")).toBeTruthy();
    // Right-click selects the row it was opened on
    expect(isHighlighted(2)).toBe(true);
  });

  it("kontextové menu nad vícenásobným výběrem nabízí hromadné akce", () => {
    renderRows();
    fireEvent.click(rowOf(1));
    fireEvent.click(rowOf(2), { metaKey: true });

    fireEvent.contextMenu(rowOf(2));
    expect(screen.getByText("bulkSelectedCount")).toBeTruthy();

    fireEvent.click(screen.getByText("bulkComplete"));

    expect(mutation("SetTasksCompleted")).toHaveBeenCalledWith({
      variables: { ids: ["t1", "t2"], isCompleted: true },
    });
    // Selection is cleared afterwards
    expect(isHighlighted(1)).toBe(false);
  });

  it("TaskItem funguje i bez okolního TaskListScope", () => {
    render(<TaskItem task={makeTask(9)} />);
    fireEvent.click(rowOf(9));
    expect(search).toBe("task=t9");
  });
});

describe("seznamy", () => {
  // @dnd-kit needs a DndContext only for dragging; rendering works without one
  vi.mock("@/components/providers/task-dnd-provider", () => ({
    useTaskDnd: () => ({ registerTaskReorder: vi.fn() }),
  }));

  it.each([
    ["TaskList", TaskList],
    ["SortableTaskList", SortableTaskList],
  ])("%s: klik překreslí jen dotčený řádek", (_name, List) => {
    render(<List tasks={tasks} />);
    expect(screen.getAllByText(/^Task \d$/)).toHaveLength(5);
    rowRenders.clear();

    fireEvent.click(rowOf(3));

    expect(search).toBe("task=t3");
    expect(rendersOf(3)).toBeGreaterThan(0);
    for (const n of [1, 2, 4, 5]) expect(rendersOf(n)).toBe(0);
  });
});
