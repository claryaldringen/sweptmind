import { createRequire } from "node:module";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdempotencyService } from "@/domain/services/idempotency.service";
import type { IIdempotencyRepository } from "@/domain/repositories/idempotency.repository";
import type { IdempotencyRecord } from "@/domain/entities/idempotency";

// Yoga is loaded by Node with the CommonJS build of graphql; the plugin must see the same one
const require = createRequire(import.meta.url);
vi.mock("graphql", () => require("graphql"));
vi.mock("graphql-yoga", () => require("graphql-yoga"));

const { createYoga, createSchema } = require("graphql-yoga") as typeof import("graphql-yoga");
const { createIdempotencyPlugin } = await import("../idempotency-plugin");

function createRepo(): IIdempotencyRepository {
  const records = new Map<string, IdempotencyRecord>();
  const id = (userId: string, key: string) => `${userId}|${key}`;
  return {
    async insertPending(input) {
      if (records.has(id(input.userId, input.key))) return false;
      records.set(id(input.userId, input.key), { ...input, response: null });
      return true;
    },
    async find(userId, key) {
      return records.get(id(userId, key));
    },
    async takeOverStale() {
      return false;
    },
    async complete(userId, key, claimId, response) {
      const record = records.get(id(userId, key));
      if (record?.claimId === claimId) record.response = response;
    },
    async deletePending(userId, key, claimId) {
      if (records.get(id(userId, key))?.claimId === claimId) records.delete(id(userId, key));
    },
    async deleteOlderThan() {},
  };
}

const KEY_A = "11111111-1111-4111-8111-111111111111";
const KEY_B = "22222222-2222-4222-8222-222222222222";

/** A real Yoga server with a mutation that is as non-idempotent as it gets. */
function createServer() {
  const state = { completed: false, toggles: 0, slow: null as Promise<void> | null };
  const yoga = createYoga<{ userId: string | null }>({
    schema: createSchema({
      typeDefs: /* GraphQL */ `
        type Task {
          id: String!
          isCompleted: Boolean!
        }
        type Query {
          task: Task!
        }
        type Mutation {
          toggle: Task!
          fail: Task!
        }
      `,
      resolvers: {
        Query: { task: () => ({ id: "t1", isCompleted: state.completed }) },
        Mutation: {
          toggle: async () => {
            if (state.slow) await state.slow;
            state.toggles++;
            state.completed = !state.completed;
            return { id: "t1", isCompleted: state.completed };
          },
          fail: () => {
            state.toggles++;
            throw new Error("boom");
          },
        },
      },
    }),
    plugins: [createIdempotencyPlugin(new IdempotencyService(createRepo(), { waitMs: 2000 }))],
    logging: false,
  });

  const send = async (query: string, options: { key?: string; userId?: string | null } = {}) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (options.key) headers["x-idempotency-key"] = options.key;
    const response = await yoga.fetch(
      "http://localhost/graphql",
      { method: "POST", headers, body: JSON.stringify({ query }) },
      { userId: options.userId === undefined ? "u1" : options.userId },
    );
    return { status: response.status, body: await response.json() };
  };

  return { state, send };
}

const TOGGLE = `mutation Toggle { toggle { id isCompleted } }`;

describe("idempotency plugin in Yoga", () => {
  let server: ReturnType<typeof createServer>;

  beforeEach(() => {
    server = createServer();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("toggles once however many times the same request arrives", async () => {
    const first = await server.send(TOGGLE, { key: KEY_A });
    const second = await server.send(TOGGLE, { key: KEY_A });
    const third = await server.send(TOGGLE, { key: KEY_A });

    expect(server.state.toggles).toBe(1);
    expect(server.state.completed).toBe(true);
    expect(first.body).toEqual({ data: { toggle: { id: "t1", isCompleted: true } } });
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it("executes again for a new key, another user, or no key at all", async () => {
    await server.send(TOGGLE, { key: KEY_A });
    await server.send(TOGGLE, { key: KEY_B });
    await server.send(TOGGLE, { key: KEY_A, userId: "u2" });
    await server.send(TOGGLE);
    await server.send(TOGGLE);

    expect(server.state.toggles).toBe(5);
  });

  it("executes once when the repeat arrives while the first request is still running", async () => {
    let finish: () => void = () => {};
    server.state.slow = new Promise<void>((resolve) => {
      finish = resolve;
    });

    const first = server.send(TOGGLE, { key: KEY_A });
    const second = server.send(TOGGLE, { key: KEY_A });
    setTimeout(finish, 300);
    const answers = await Promise.all([first, second]);

    expect(server.state.toggles).toBe(1);
    expect(answers[1]).toEqual(answers[0]);
  });

  it("does not remember a refused mutation – a retry with the same key runs again", async () => {
    const FAIL = `mutation Fail { fail { id } }`;

    const first = await server.send(FAIL, { key: KEY_A });
    const second = await server.send(FAIL, { key: KEY_A });

    expect(first.body.errors).toHaveLength(1);
    expect(second.body.errors).toHaveLength(1);
    expect(server.state.toggles).toBe(2);
  });

  it("does not store queries", async () => {
    const QUERY = `query Task { task { isCompleted } }`;

    const before = await server.send(QUERY, { key: KEY_A });
    await server.send(TOGGLE, { key: KEY_B });
    const after = await server.send(QUERY, { key: KEY_A });

    expect(before.body.data.task.isCompleted).toBe(false);
    expect(after.body.data.task.isCompleted).toBe(true);
  });

  it("refuses the key for a different mutation", async () => {
    await server.send(TOGGLE, { key: KEY_A });

    const other = await server.send(`mutation Other { toggle { id } }`, { key: KEY_A });

    expect(other.body.errors[0].extensions.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(server.state.toggles).toBe(1);
  });
});
