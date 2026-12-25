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

export class OpenAiCompatibleProvider implements ILlmProvider {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly apiKey: string;

  constructor(
    apiKey = process.env.LLM_API_KEY || "",
    baseUrl = process.env.LLM_BASE_URL || "https://api.openai.com/v1",
    model = process.env.LLM_MODEL || "gpt-4o-mini",
  ) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.model = model;
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async analyzeTask(
    title: string,
    locale: string,
    context: LlmContext,
    model?: string,
  ): Promise<LlmResponse> {
    const res = await fetchLlm(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: model ?? this.model,
        messages: [
          { role: "system", content: getAnalyzePrompt(locale) },
          { role: "user", content: formatUserMessage(title, context) },
        ],
        temperature: 0.3,
        response_format: { type: "json_object" },
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new LlmError("unavailable", `LLM API error: ${res.status} ${body.slice(0, 500)}`);
    }

    const data = (await readLlmJson(res)) as {
      choices?: { message?: { content?: unknown } }[];
    };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content) {
      throw new LlmError("invalid_response", "Empty response from LLM API");
    }

    return parseResponse(parseLlmContent(content));
  }
}
