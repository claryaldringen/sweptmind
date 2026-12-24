import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  IDEMPOTENCY_RETENTION_MS,
  IDEMPOTENCY_STALE_AFTER_MS,
  IdempotencyInProgressError,
  IdempotencyKeyReusedError,
  IdempotencyService,
} from "../idempotency.service";
import type { IIdempotencyRepository } from "../../repositories/idempotency.repository";
import type {
  IdempotencyClaimInput,
  IdempotencyRecord,
  IdempotentResponse,
} from "../../entities/idempotency";

/** Behaves like the table: one record per user and key, conditional updates are atomic. */
class InMemoryIdempotencyRepository implements IIdempotencyRepository {
  records = new Map<string, IdempotencyRecord>();
  deleteOlderThan = vi.fn(async (date: Date) => {
    for (const [id, record] of this.records) {
      if (record.createdAt < date) this.records.delete(id);
    }
  });

  private id(userId: string, key: string) {
    return `${userId}\u0000${key}`;
  }

  async insertPending(input: IdempotencyClaimInput) {
    const id = this.id(input.userId, input.key);
    if (this.records.has(id)) return false;
    this.records.set(id, { ...input, response: null });
    return true;
  }

  async find(userId: string, key: string) {
    const record = this.records.get(this.id(userId, key));
    return record ? { ...record } : undefined;
  }

  async takeOverStale(input: IdempotencyClaimInput, startedBefore: Date) {
    const record = this.records.get(this.id(input.userId, input.key));
    if (!record || record.response !== null || !(record.createdAt < startedBefore)) return false;
    record.claimId = input.claimId;
    record.createdAt = input.createdAt;
    return true;
  }

  async complete(userId: string, key: string, claimId: string, response: IdempotentResponse) {
    const record = this.records.get(this.id(userId, key));
    if (record?.claimId === claimId) record.response = response;
  }

  async deletePending(userId: string, key: string, claimId: string) {
    const record = this.records.get(this.id(userId, key));
    if (record?.claimId === claimId && record.response === null) {
      this.records.delete(this.id(userId, key));
    }
  }
}

const KEY = "3f0c7c1e-6a54-4f0b-9d5e-0c1b2a3d4e5f";
const RESPONSE = { data: { toggleTaskCompleted: { id: "t1", isCompleted: true } } };

describe("IdempotencyService", () => {
  let repo: InMemoryIdempotencyRepository;
  let nowMs: number;
  let service: IdempotencyService;
  /** Runs while the service waits between two looks at the record */
  let whileWaiting: () => Promise<void>;

  beforeEach(() => {
    repo = new InMemoryIdempotencyRepository();
    nowMs = Date.parse("2026-12-24T10:00:00Z");
    whileWaiting = async () => {};
    let claims = 0;
    service = new IdempotencyService(repo, {
      now: () => new Date(nowMs),
      sleep: async (ms) => {
        nowMs += ms;
        await whileWaiting();
      },
      newClaimId: () => `claim-${++claims}`,
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("lets the first request execute", async () => {
    const claim = await service.claim("u1", KEY, "ToggleTaskCompleted");

    expect(claim).toEqual({ status: "execute", claimId: "claim-1" });
  });

  it("answers a repeat with the stored response instead of executing again", async () => {
    const first = await service.claim("u1", KEY, "ToggleTaskCompleted");
    if (first.status !== "execute") throw new Error("expected to execute");
    await service.complete("u1", KEY, first.claimId, RESPONSE);

    const second = await service.claim("u1", KEY, "ToggleTaskCompleted");
    const third = await service.claim("u1", KEY, "ToggleTaskCompleted");

    expect(second).toEqual({ status: "replay", response: RESPONSE });
    expect(third).toEqual({ status: "replay", response: RESPONSE });
  });

  it("keeps the same key of two users apart", async () => {
    const mine = await service.claim("u1", KEY, "ToggleTaskCompleted");
    if (mine.status !== "execute") throw new Error("expected to execute");
    await service.complete("u1", KEY, mine.claimId, RESPONSE);

    const theirs = await service.claim("u2", KEY, "ToggleTaskCompleted");

    expect(theirs.status).toBe("execute");
  });

  it("executes once when two requests with the same key arrive together", async () => {
    let executions = 0;
    const request = async () => {
      const claim = await service.claim("u1", KEY, "CreateTask");
      if (claim.status === "replay") return claim.response;
      executions++;
      await service.complete("u1", KEY, claim.claimId, RESPONSE);
      return RESPONSE;
    };

    const answers = await Promise.all([request(), request(), request()]);

    expect(executions).toBe(1);
    expect(answers).toEqual([RESPONSE, RESPONSE, RESPONSE]);
  });

  it("makes a repeat wait for the first request that is still running", async () => {
    const first = await service.claim("u1", KEY, "CreateTask");
    if (first.status !== "execute") throw new Error("expected to execute");
    let waits = 0;
    whileWaiting = async () => {
      if (++waits === 3) await service.complete("u1", KEY, first.claimId, RESPONSE);
    };

    const second = await service.claim("u1", KEY, "CreateTask");

    expect(second).toEqual({ status: "replay", response: RESPONSE });
    expect(waits).toBe(3);
  });

  it("tells the repeat to come later when the first request does not finish in time", async () => {
    await service.claim("u1", KEY, "CreateTask");

    await expect(service.claim("u1", KEY, "CreateTask")).rejects.toBeInstanceOf(
      IdempotencyInProgressError,
    );
    // Nothing was taken from the request that is still running
    expect((await repo.find("u1", KEY))?.claimId).toBe("claim-1");
  });

  it("lets a later request execute after the first one was refused", async () => {
    const first = await service.claim("u1", KEY, "UpdateTask");
    if (first.status !== "execute") throw new Error("expected to execute");
    await service.release("u1", KEY, first.claimId);

    const second = await service.claim("u1", KEY, "UpdateTask");

    expect(second.status).toBe("execute");
  });

  it("hands the key to a waiting repeat when the first request is refused meanwhile", async () => {
    const first = await service.claim("u1", KEY, "UpdateTask");
    if (first.status !== "execute") throw new Error("expected to execute");
    whileWaiting = () => service.release("u1", KEY, first.claimId);

    const second = await service.claim("u1", KEY, "UpdateTask");

    expect(second).toEqual({ status: "execute", claimId: "claim-2" });
  });

  it("takes over a request that died without finishing", async () => {
    const dead = await service.claim("u1", KEY, "CloneTask");
    if (dead.status !== "execute") throw new Error("expected to execute");
    nowMs += IDEMPOTENCY_STALE_AFTER_MS + 1000;

    const next = await service.claim("u1", KEY, "CloneTask");
    expect(next).toEqual({ status: "execute", claimId: "claim-2" });

    // The dead request can no longer overwrite or release what the new one owns
    await service.complete("u1", KEY, dead.claimId, { data: { late: true } });
    await service.release("u1", KEY, dead.claimId);
    expect((await repo.find("u1", KEY))?.response).toBeNull();

    if (next.status !== "execute") throw new Error("expected to execute");
    await service.complete("u1", KEY, next.claimId, RESPONSE);
    expect(await service.claim("u1", KEY, "CloneTask")).toEqual({
      status: "replay",
      response: RESPONSE,
    });
  });

  it("refuses a key that was used for a different operation", async () => {
    const first = await service.claim("u1", KEY, "CreateTask");
    if (first.status !== "execute") throw new Error("expected to execute");
    await service.complete("u1", KEY, first.claimId, RESPONSE);

    await expect(service.claim("u1", KEY, "DeleteTask")).rejects.toBeInstanceOf(
      IdempotencyKeyReusedError,
    );
  });

  it("deletes old records at most once an hour", async () => {
    await service.claim("u1", "key-aaaaaaaaaaaaaaaa", "CreateTask");
    await service.claim("u1", "key-bbbbbbbbbbbbbbbb", "CreateTask");

    expect(repo.deleteOlderThan).toHaveBeenCalledTimes(1);
    expect(repo.deleteOlderThan).toHaveBeenCalledWith(new Date(nowMs - IDEMPOTENCY_RETENTION_MS));

    nowMs += 61 * 60 * 1000;
    await service.claim("u1", "key-cccccccccccccccc", "CreateTask");

    expect(repo.deleteOlderThan).toHaveBeenCalledTimes(2);
  });

  it("does not fail the request when the cleanup fails", async () => {
    repo.deleteOlderThan.mockRejectedValueOnce(new Error("db down"));

    await expect(service.claim("u1", KEY, "CreateTask")).resolves.toMatchObject({
      status: "execute",
    });
  });
});
