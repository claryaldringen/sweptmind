import { describe, it, expect, vi } from "vitest";
import { createDataLoaders } from "../dataloaders";
import type { Repos } from "@/infrastructure/container";

/**
 * Repos that hold data for two tasks: "mine" (owned by user-1) and "theirs" (someone else's).
 * Every by-task lookup returns data for whatever ids it is asked about – so anything that
 * comes back for "theirs" would be a leak.
 */
function makeRepos() {
  const byTask =
    <V>(value: (taskId: string) => V) =>
    (taskIds: string[]) =>
      Promise.resolve(new Map(taskIds.map((id) => [id, value(id)])));

  const repos = {
    taskOwnership: {
      findOwnedIds: vi.fn((taskIds: string[], userId: string) =>
        Promise.resolve(new Set(userId === "user-1" ? taskIds.filter((id) => id === "mine") : [])),
      ),
    },
    step: { findByTaskIds: vi.fn(byTask((id) => [{ id: `step-of-${id}` }])) },
    tag: { findByTaskIds: vi.fn(byTask((id) => [{ id: `tag-of-${id}` }])) },
    attachment: { findByTaskIds: vi.fn(byTask((id) => [{ id: `file-of-${id}` }])) },
    aiAnalysis: { findByTaskIds: vi.fn(byTask((id) => ({ id: `ai-of-${id}` }))) },
    calendarSync: { findByTaskIds: vi.fn(byTask((id) => ({ id: `sync-of-${id}` }))) },
    sharedTask: {
      findBySourceTaskIds: vi.fn(byTask((id) => [{ id: `share-of-${id}` }])),
      findByTargetTaskIds: vi.fn(byTask((id) => ({ id: `source-of-${id}` }))),
    },
  };
  return repos;
}

describe("createDataLoaders – data úkolu jen pro vlastníka", () => {
  it("vlastní úkol dostane svoje data, cizí prázdno", async () => {
    const repos = makeRepos();
    const loaders = createDataLoaders(repos as unknown as Repos, "user-1");

    const [mineSteps, theirSteps] = await Promise.all([
      loaders.stepsByTaskId.load("mine"),
      loaders.stepsByTaskId.load("theirs"),
    ]);
    expect(mineSteps).toEqual([{ id: "step-of-mine" }]);
    expect(theirSteps).toEqual([]);
    // Na cizí úkol se repozitář kroků vůbec neptá
    expect(repos.step.findByTaskIds).toHaveBeenCalledWith(["mine"]);

    expect(await loaders.tagsByTaskId.load("theirs")).toEqual([]);
    expect(await loaders.attachmentsByTaskId.load("theirs")).toEqual([]);
    expect(await loaders.aiAnalysisByTaskId.load("theirs")).toBeNull();
    expect(await loaders.calendarSyncByTaskId.load("theirs")).toBeNull();
    expect(await loaders.sharedTasksBySourceTaskId.load("theirs")).toEqual([]);
    expect(await loaders.sharedTaskByTargetTaskId.load("theirs")).toBeUndefined();

    expect(await loaders.tagsByTaskId.load("mine")).toEqual([{ id: "tag-of-mine" }]);
    expect(await loaders.attachmentsByTaskId.load("mine")).toEqual([{ id: "file-of-mine" }]);
    expect(await loaders.aiAnalysisByTaskId.load("mine")).toEqual({ id: "ai-of-mine" });
    expect(await loaders.calendarSyncByTaskId.load("mine")).toEqual({ id: "sync-of-mine" });
    expect(await loaders.sharedTasksBySourceTaskId.load("mine")).toEqual([{ id: "share-of-mine" }]);
    expect(await loaders.sharedTaskByTargetTaskId.load("mine")).toEqual({ id: "source-of-mine" });

    for (const repo of [repos.tag, repos.attachment, repos.aiAnalysis, repos.calendarSync]) {
      expect(repo.findByTaskIds).not.toHaveBeenCalledWith(expect.arrayContaining(["theirs"]));
    }
  });

  it("vlastnictví se pro celý požadavek ověří jedním dotazem na úkol", async () => {
    const repos = makeRepos();
    const loaders = createDataLoaders(repos as unknown as Repos, "user-1");

    await Promise.all([
      loaders.stepsByTaskId.load("mine"),
      loaders.tagsByTaskId.load("mine"),
      loaders.attachmentsByTaskId.load("mine"),
      loaders.aiAnalysisByTaskId.load("mine"),
    ]);

    expect(repos.taskOwnership.findOwnedIds).toHaveBeenCalledTimes(1);
    expect(repos.taskOwnership.findOwnedIds).toHaveBeenCalledWith(["mine"], "user-1");
  });

  it("nepřihlášený nedostane nic", async () => {
    const repos = makeRepos();
    const loaders = createDataLoaders(repos as unknown as Repos, "");

    expect(await loaders.stepsByTaskId.load("mine")).toEqual([]);
    expect(repos.step.findByTaskIds).not.toHaveBeenCalled();
  });
});
