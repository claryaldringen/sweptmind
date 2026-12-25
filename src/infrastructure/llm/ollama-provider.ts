import {
  LlmError,
  type ILlmProvider,
  type LlmResponse,
  type LlmContext,
} from "@/domain/ports/llm-provider";
import { getAnalyzePrompt } from "./system-prompt";
import {
  fetchLlm,
  formatUserMessage,
  parseLlmContent,
  parseResponse,
  readLlmJson,
} from "./llm-shared";

export class OllamaProvider implements ILlmProvider {
  private readonly baseUrl: string;
  private readonly model: string;

  constructor(
    baseUrl = process.env.OLLAMA_BASE_URL || "http://localhost:11434",
    model = process.env.OLLAMA_MODEL || "llama3.1",
  ) {
    this.baseUrl = baseUrl;
    this.model = model;
  }

  isConfigured(): boolean {
    return true; // Ollama is local, always available if configured
  }

  async analyzeTask(
    title: string,
    locale: string,
    context: LlmContext,
    model?: string,
  ): Promise<LlmResponse> {
    const res = await fetchLlm(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: model ?? this.model,
        messages: [
          { role: "system", content: getAnalyzePrompt(locale) },
          { role: "user", content: formatUserMessage(title, context) },
        ],
        stream: false,
        format: "json",
      }),
    });

    if (!res.ok) {
      throw new LlmError("unavailable", `Ollama API error: ${res.status}`);
    }

    const data = (await readLlmJson(res)) as { message?: { content?: unknown } };
    const content = data.message?.content;
    if (typeof content !== "string" || !content) {
      throw new LlmError("invalid_response", "Empty response from Ollama");
    }

    const parsed = parseLlmContent(content);
    const result = parseResponse(parsed);
    if (Array.isArray(parsed.steps) && (!result.steps || result.steps.length === 0)) {
      console.warn(
        "[Ollama] Steps were returned but all had empty titles. Raw:",
        JSON.stringify(parsed.steps),
      );
    }
    return result;
  }
}
