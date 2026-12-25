import { beforeEach, describe, expect, it, vi } from "vitest";
import { parse, type ExecutionResult } from "graphql";
import { createIdempotencyPlugin, storableResponse } from "../idempotency-plugin";
import {
  IdempotencyInProgressError,
  IdempotencyKeyReusedError,
} from "@/domain/services/idempotency.service";

const KEY = "3f0c7c1e-6a54-4f0b-9d5e-0c1b2a3d4e5f";
const TOGGLE = `mutation ToggleTaskCompleted { toggleTaskCompleted(id: "t1") { id isCompleted } }`;
const OK: ExecutionResult = { data: { toggleTaskCompleted: { id: "t1", isCompleted: true } } };

function createService() {
  return {
    claim: vi.fn().mockResolvedValue({ status: "execute", claimId: "claim-1" }),
    complete: vi.fn().mockResolvedValue(undefined),
    release: vi.fn().mockResolvedValue(undefined),
  };
}

type Service = ReturnType<typeof createService>;

/** Drives the plugin the way envelop does: onExecute → (execute) → onExecuteDone. */
async function execute(
  service: Service,
  options: {
    source?: string;
    key?: string | null;
    userId?: string | null;
    result?: ExecutionResult;
  } = {},
) {
  const plugin = createIdempotencyPlugin(service as never);
  const headers = new Headers();
  const key = options.key === undefined ? KEY : options.key;
  if (key) headers.set("X-Idempotency-Key", key);

  let stopped: ExecutionResult | null = null;
  const resolver = vi.fn(() => options.result ?? OK);

  const hooks = await plugin.onExecute!({
    args: {
      document: parse(options.source ?? TOGGLE),
      contextValue: {
        userId: options.userId === undefined ? "u1" : options.userId,
        request: { headers },
      },
    },
    setResultAndStopExecution: (result: ExecutionResult) => {
      stopped = result;
    },
  } as never);

  if (stopped) return { result: stopped as ExecutionResult, resolver };

  const result = resolver();
  if (hooks && hooks.onExecuteDone) {
    await hooks.onExecuteDone({ result, args: {}, setResult: () => {} } as never);
  }
  return { result, resolver };
}

describe("idempotency plugin", () => {
  let service: Service;

  beforeEach(() => {
    service = createService();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("executes a keyed mutation and stores its answer", async () => {
    const { result, resolver } = await execute(service);

    expect(service.claim).toHaveBeenCalledWith("u1", KEY, "ToggleTaskCompleted");
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(result).toEqual(OK);
    expect(service.complete).toHaveBeenCalledWith("u1", KEY, "claim-1", OK);
    expect(service.release).not.toHaveBeenCalled();
  });

  it("answers a repeat with the stored result without executing", async () => {
    service.claim.mockResolvedValue({ status: "replay", response: OK });

    const { result, resolver } = await execute(service);

    expect(resolver).not.toHaveBeenCalled();
    expect(result).toEqual(OK);
    expect(service.complete).not.toHaveBeenCalled();
  });

  it("leaves requests without a key alone (CLI, older clients)", async () => {
    const { resolver } = await execute(service, { key: null });

    expect(service.claim).not.toHaveBeenCalled();
    expect(resolver).toHaveBeenCalledTimes(1);
  });

  it("ignores a key that does not look like one", async () => {
    await execute(service, { key: "short" });
    await execute(service, { key: "x".repeat(200) });
    await execute(service, { key: "has spaces and ; inside it" });

    expect(service.claim).not.toHaveBeenCalled();
  });

  it("leaves queries and signed-out requests alone", async () => {
    await execute(service, { source: `query Tasks { tasks { id } }` });
    await execute(service, { userId: null });

    expect(service.claim).not.toHaveBeenCalled();
  });

  it("releases the key when the mutation is refused, so it can be sent again", async () => {
    const refused: ExecutionResult = {
      data: null,
      errors: [{ message: "Task not found", path: ["toggleTaskCompleted"] } as never],
    };

    const { result } = await execute(service, { result: refused });

    expect(result).toBe(refused);
    expect(service.complete).not.toHaveBeenCalled();
    expect(service.release).toHaveBeenCalledWith("u1", KEY, "claim-1");
  });

  it("asks the client to retry later while the first request is still running", async () => {
    service.claim.mockRejectedValue(new IdempotencyInProgressError());

    const { result, resolver } = await execute(service);

    expect(resolver).not.toHaveBeenCalled();
    expect(result.errors?.[0].extensions).toMatchObject({
      code: "IDEMPOTENCY_IN_PROGRESS",
      http: { status: 503 },
    });
  });

  it("refuses a key reused for another operation", async () => {
    service.claim.mockRejectedValue(new IdempotencyKeyReusedError());

    const { result, resolver } = await execute(service);

    expect(resolver).not.toHaveBeenCalled();
    expect(result.errors?.[0].extensions?.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("executes without protection when the store is unavailable", async () => {
    service.claim.mockRejectedValue(new Error('relation "idempotency_keys" does not exist'));

    const { result, resolver } = await execute(service);

    expect(resolver).toHaveBeenCalledTimes(1);
    expect(result).toEqual(OK);
    expect(service.complete).not.toHaveBeenCalled();
  });

  it("does not fail the mutation when its answer cannot be stored", async () => {
    service.complete.mockRejectedValue(new Error("db down"));

    const { result } = await execute(service);

    expect(result).toEqual(OK);
  });
});

describe("storableResponse", () => {
  it("stores a clean result", () => {
    expect(storableResponse(OK)).toEqual(OK);
  });

  it("does not store a mutation that threw", () => {
    expect(
      storableResponse({
        data: { toggleTaskCompleted: null },
        errors: [{ message: "Task not found", path: ["toggleTaskCompleted"] } as never],
      }),
    ).toBeNull();
    expect(storableResponse({ errors: [{ message: "Not authorized" } as never] })).toBeNull();
  });

  it("stores a mutation that went through even if reading its result failed", () => {
    const stored = storableResponse({
      data: { createTask: { id: "t1", steps: null } },
      errors: [{ message: "connection reset by 10.0.0.5", path: ["createTask", "steps"] } as never],
    });

    expect(stored).toEqual({
      data: { createTask: { id: "t1", steps: null } },
      errors: [{ message: "Unexpected error.", path: ["createTask", "steps"] }],
    });
  });
});
