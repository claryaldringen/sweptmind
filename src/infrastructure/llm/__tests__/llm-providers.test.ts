import { afterEach, describe, expect, it, vi } from "vitest";
import { LlmError, type LlmContext } from "@/domain/ports/llm-provider";
import { fetchLlm, parseLlmContent } from "../llm-shared";
import { OpenAiCompatibleProvider } from "../openai-compatible-provider";
import { OllamaProvider } from "../ollama-provider";

const context: LlmContext = {
  lists: [],
  tasks: [],
  deviceContext: null,
  listName: null,
  steps: [],
  completedTaskHistory: [],
};

/** A server that never answers, but lets go when the request is aborted (like fetch does). */
function hangingFetch() {
  return vi.fn(
    (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) reject(signal.reason);
        signal?.addEventListener("abort", () => reject(signal.reason));
      }),
  );
}

async function kindOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(LlmError);
  return (error as LlmError).kind;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchLlm", () => {
  it("po uplynutí limitu skončí chybou timeout", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    expect(await kindOf(fetchLlm("http://llm.test", {}, 10))).toBe("timeout");
  });

  it("síťová chyba je unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    expect(await kindOf(fetchLlm("http://llm.test", {}))).toBe("unavailable");
  });
});

describe("parseLlmContent", () => {
  it("odmítne odpověď, která není JSON objekt", () => {
    expect(() => parseLlmContent("not json")).toThrow(LlmError);
    expect(() => parseLlmContent("[1]")).toThrow(LlmError);
    expect(parseLlmContent('{"isActionable":true}')).toEqual({ isActionable: true });
  });
});

describe.each([
  ["OpenAiCompatibleProvider", () => new OpenAiCompatibleProvider("key", "http://llm.test/v1")],
  ["OllamaProvider", () => new OllamaProvider("http://llm.test")],
])("%s", (_name, create) => {
  it("volá fetch s časovým limitem", async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());

    expect(await kindOf(create().analyzeTask("Task", "en", context))).toBe("timeout");

    expect(timeoutSpy).toHaveBeenCalledWith(20_000);
    expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    timeoutSpy.mockRestore();
  });

  it("HTTP chyba poskytovatele je unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("down", { status: 503 })));
    expect(await kindOf(create().analyzeTask("Task", "en", context))).toBe("unavailable");
  });

  it("nepoužitelná odpověď je invalid_response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>", { status: 200 })));
    expect(await kindOf(create().analyzeTask("Task", "en", context))).toBe("invalid_response");

    const body = { choices: [{ message: { content: "oops" } }], message: { content: "oops" } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
    expect(await kindOf(create().analyzeTask("Task", "en", context))).toBe("invalid_response");
  });

  it("platnou odpověď rozparsuje", async () => {
    const content = JSON.stringify({ isActionable: true });
    const body = { choices: [{ message: { content } }], message: { content } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));

    const result = await create().analyzeTask("Task", "en", context);

    expect(result.isActionable).toBe(true);
  });
});
