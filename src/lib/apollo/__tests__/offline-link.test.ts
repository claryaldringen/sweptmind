import { describe, expect, it, vi } from "vitest";
import { ApolloClient, ApolloLink, gql, InMemoryCache, Observable } from "@apollo/client";
import { CombinedGraphQLErrors, ServerError } from "@apollo/client/errors";
import { createOfflineLink } from "../offline-link";
import { REPLAY_CONTEXT_KEY } from "../sync-manager";

const GET_TASK = gql`
  query GetTask {
    task {
      id
      isCompleted
      steps {
        id
        title
      }
    }
  }
`;

const TOGGLE = gql`
  mutation ToggleTaskCompleted($id: String!) {
    toggleTaskCompleted(id: $id) {
      id
      isCompleted
    }
  }
`;

const CREATE_STEP = gql`
  mutation CreateStep($input: CreateStepInput!) {
    createStep(input: $input) {
      id
      title
    }
  }
`;

const DELETE_ACCOUNT = gql`
  mutation DeleteAccount($email: String!) {
    deleteAccount(email: $email)
  }
`;

type Terminating = (operation: ApolloLink.Operation) => Observable<ApolloLink.Result>;

function setup(options: { shouldQueue: boolean; network?: Terminating }) {
  const sync = {
    shouldQueue: vi.fn(() => options.shouldQueue),
    enqueue: vi.fn().mockResolvedValue(undefined),
  };
  const network = vi.fn<Terminating>(
    options.network ??
      (() => new Observable((observer) => observer.error(new Error("unexpected request")))),
  );
  const cache = new InMemoryCache();
  const client = new ApolloClient({
    cache,
    link: createOfflineLink(sync).concat(new ApolloLink((operation) => network(operation))),
  });
  cache.writeQuery({
    query: GET_TASK,
    data: {
      task: {
        __typename: "Task",
        id: "t1",
        isCompleted: false,
        steps: [{ __typename: "Step", id: "s1", title: "First" }],
      },
    },
  });
  const readTask = () =>
    cache.readQuery<{ task: { isCompleted: boolean; steps: unknown[] } }>({
      query: GET_TASK,
    })!.task;
  return { sync, network, client, cache, readTask };
}

const toggleOptimistic = {
  toggleTaskCompleted: { __typename: "Task" as const, id: "t1", isCompleted: true },
};

const failing =
  (error: unknown): Terminating =>
  () =>
    new Observable((observer) => observer.error(error));

describe("offline link", () => {
  it("queues an offline mutation and keeps its optimistic result in the cache", async () => {
    const { sync, network, client, readTask } = setup({ shouldQueue: true });

    const result = await client.mutate({
      mutation: TOGGLE,
      variables: { id: "t1" },
      optimisticResponse: toggleOptimistic,
    });

    expect(network).not.toHaveBeenCalled();
    expect(sync.enqueue).toHaveBeenCalledTimes(1);
    const [name, document, variables] = sync.enqueue.mock.calls[0];
    expect(name).toBe("ToggleTaskCompleted");
    expect(document).toContain("mutation ToggleTaskCompleted");
    expect(variables).toEqual({ id: "t1" });
    expect(result.data).toEqual(toggleOptimistic);
    // Written as real data – survives the removal of the optimistic layer
    expect(readTask().isCompleted).toBe(true);
  });

  it("runs the mutation's update with a function optimisticResponse", async () => {
    const { client, readTask } = setup({ shouldQueue: true });

    await client.mutate<
      { createStep: { __typename: "Step"; id: string; title: string } },
      { input: { id: string; title: string } }
    >({
      mutation: CREATE_STEP,
      variables: { input: { id: "s2", title: "Second" } },
      optimisticResponse: ({ input }) => ({
        createStep: { __typename: "Step" as const, id: input.id, title: input.title },
      }),
      update(cache, { data }) {
        if (!data?.createStep) return;
        cache.modify({
          id: cache.identify({ __typename: "Task", id: "t1" }),
          fields: {
            steps(existing = []) {
              const ref = cache.writeFragment({
                data: data.createStep,
                fragment: gql`
                  fragment NewStep on Step {
                    id
                    title
                  }
                `,
              });
              return [...existing, ref];
            },
          },
        });
      },
    });

    expect(readTask().steps).toEqual([
      { __typename: "Step", id: "s1", title: "First" },
      { __typename: "Step", id: "s2", title: "Second" },
    ]);
  });

  it("answers a queued mutation without optimisticResponse with null fields, quietly", async () => {
    const { sync, client, readTask } = setup({ shouldQueue: true });
    // Apollo reports "Missing field … while writing result" through console.error
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const update = vi.fn();

    try {
      const result = await client.mutate({
        mutation: gql`
          mutation ToggleTwo($id: String!) {
            toggleTaskCompleted(id: $id) {
              id
              isCompleted
            }
            second: toggleTaskCompleted(id: $id) {
              id
            }
          }
        `,
        variables: { id: "t1" },
        update,
      });

      expect(sync.enqueue).toHaveBeenCalledTimes(1);
      expect(result.data).toEqual({ toggleTaskCompleted: null, second: null });
      expect(update.mock.calls[0][1].data).toEqual({ toggleTaskCompleted: null, second: null });
      expect(readTask().isCompleted).toBe(false);
      expect(consoleError).not.toHaveBeenCalled();
      expect(consoleWarn).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
      consoleWarn.mockRestore();
    }
  });

  it("still reports a field missing from a real server answer", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = setup({
      shouldQueue: false,
      network: () =>
        new Observable((observer) => {
          observer.next({ data: {} });
          observer.complete();
        }),
    });

    try {
      await client.mutate({ mutation: TOGGLE, variables: { id: "t1" } });
      expect(consoleError).toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("forwards mutations when online and nothing is pending", async () => {
    const { sync, network, client, readTask } = setup({
      shouldQueue: false,
      network: () =>
        new Observable((observer) => {
          observer.next({ data: toggleOptimistic });
          observer.complete();
        }),
    });

    await client.mutate({ mutation: TOGGLE, variables: { id: "t1" } });

    expect(network).toHaveBeenCalledTimes(1);
    expect(sync.enqueue).not.toHaveBeenCalled();
    expect(readTask().isCompleted).toBe(true);
  });

  it("queues a mutation that fails on the network although the browser says online", async () => {
    const { sync, network, client, readTask } = setup({
      shouldQueue: false,
      network: failing(new TypeError("Failed to fetch")),
    });

    await client.mutate({
      mutation: TOGGLE,
      variables: { id: "t1" },
      optimisticResponse: toggleOptimistic,
    });

    expect(network).toHaveBeenCalledTimes(1);
    expect(sync.enqueue).toHaveBeenCalledTimes(1);
    expect(readTask().isCompleted).toBe(true);
  });

  it("does not queue a mutation the server answered with an error", async () => {
    const serverError = new ServerError("Response not successful: 500", {
      response: new Response("", { status: 500 }),
      bodyText: "",
    });
    const { sync, client, readTask } = setup({ shouldQueue: false, network: failing(serverError) });

    await expect(
      client.mutate({
        mutation: TOGGLE,
        variables: { id: "t1" },
        optimisticResponse: toggleOptimistic,
      }),
    ).rejects.toBe(serverError);

    expect(sync.enqueue).not.toHaveBeenCalled();
    expect(readTask().isCompleted).toBe(false);
  });

  it("does not queue a mutation refused with a GraphQL error", async () => {
    const { sync, client } = setup({
      shouldQueue: false,
      network: () =>
        new Observable((observer) => {
          observer.next({ data: null, errors: [{ message: "Task not found" }] });
          observer.complete();
        }),
    });

    await expect(client.mutate({ mutation: TOGGLE, variables: { id: "t1" } })).rejects.toSatisfy(
      (error) => CombinedGraphQLErrors.is(error),
    );
    expect(sync.enqueue).not.toHaveBeenCalled();
  });

  it("lets replayed mutations through even when the queue is not empty", async () => {
    const { sync, network, client } = setup({
      shouldQueue: true,
      network: () =>
        new Observable((observer) => {
          observer.next({ data: toggleOptimistic });
          observer.complete();
        }),
    });

    await client.mutate({
      mutation: TOGGLE,
      variables: { id: "t1" },
      context: { [REPLAY_CONTEXT_KEY]: true },
    });

    expect(network).toHaveBeenCalledTimes(1);
    expect(sync.enqueue).not.toHaveBeenCalled();
  });

  it("never queues mutations that need the real answer", async () => {
    const { sync, network, client } = setup({
      shouldQueue: true,
      network: failing(new TypeError("Failed to fetch")),
    });

    await expect(
      client.mutate({ mutation: DELETE_ACCOUNT, variables: { email: "a@b.c" } }),
    ).rejects.toThrow("Failed to fetch");

    expect(network).toHaveBeenCalledTimes(1);
    expect(sync.enqueue).not.toHaveBeenCalled();
  });

  it("does not touch queries", async () => {
    const { sync, network, client } = setup({
      shouldQueue: true,
      network: () =>
        new Observable((observer) => {
          observer.next({ data: { task: null } });
          observer.complete();
        }),
    });

    await client.query({ query: GET_TASK, fetchPolicy: "network-only" });

    expect(network).toHaveBeenCalledTimes(1);
    expect(sync.enqueue).not.toHaveBeenCalled();
  });

  describe("idempotency key", () => {
    const sentKey = (operation: ApolloLink.Operation): string | undefined =>
      operation.getContext().headers?.["x-idempotency-key"];

    it("sends a key with a direct mutation and queues the same key when the response is lost", async () => {
      const sent: Array<string | undefined> = [];
      const { sync, client } = setup({
        shouldQueue: false,
        network: (operation) => {
          sent.push(sentKey(operation));
          // The server may have applied the mutation – only the answer did not arrive
          return new Observable((observer) => observer.error(new TypeError("Failed to fetch")));
        },
      });

      await client.mutate({
        mutation: TOGGLE,
        variables: { id: "t1" },
        optimisticResponse: toggleOptimistic,
      });

      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatch(/^[0-9a-f-]{36}$/);
      expect(sync.enqueue).toHaveBeenCalledTimes(1);
      expect(sync.enqueue.mock.calls[0][3]).toBe(sent[0]);
    });

    it("gives every mutation its own key", async () => {
      const { sync, client } = setup({ shouldQueue: true });

      for (let i = 0; i < 2; i++) {
        await client.mutate({
          mutation: TOGGLE,
          variables: { id: "t1" },
          optimisticResponse: toggleOptimistic,
        });
      }

      const [first, second] = sync.enqueue.mock.calls.map((call) => call[3]);
      expect(first).toMatch(/^[0-9a-f-]{36}$/);
      expect(second).toMatch(/^[0-9a-f-]{36}$/);
      expect(first).not.toBe(second);
    });

    it("keeps the key of a replayed mutation and the caller's other headers", async () => {
      const sent: Array<Record<string, string>> = [];
      const { client } = setup({
        shouldQueue: true,
        network: (operation) => {
          sent.push(operation.getContext().headers);
          return new Observable((observer) => {
            observer.next({ data: toggleOptimistic });
            observer.complete();
          });
        },
      });

      await client.mutate({
        mutation: TOGGLE,
        variables: { id: "t1" },
        context: { [REPLAY_CONTEXT_KEY]: true, headers: { "x-idempotency-key": "stored-key" } },
      });

      expect(sent).toEqual([{ "x-idempotency-key": "stored-key" }]);
    });
  });
});
