import OpenAI from "openai";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { config } from "@/lib/config";
import { logger } from "@/lib/logger";

// ─── Public Interface ─────────────────────────────────────────────────────────

export interface LlmClient {
  chat(
    prompt: string,
    options?: LlmChatOptions
  ): Promise<LlmChatResult>;
}

export interface LlmChatOptions {
  temperature?: number;
  maxTokens?: number;
  responseFormat?: "text" | "json_object";
}

export interface LlmChatResult {
  content: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
  };
}

export class LlmError extends Error {
  constructor(
    message: string,
    public readonly provider: "openai" | "gemini",
    public readonly statusCode?: number
  ) {
    super(message);
    this.name = "LlmError";
  }
}

// ─── Prompt Template Rendering ────────────────────────────────────────────────

/**
 * Replace {{variable_name}} placeholders in a prompt template.
 * Missing keys are replaced with an empty string.
 */
export function renderPrompt(
  template: string,
  vars: Record<string, string>
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? "");
}

// ─── Sleep helper for retry backoff ──────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── OpenAI-compatible Adapter ────────────────────────────────────────────────

class OpenAiCompatAdapter implements LlmClient {
  private readonly client: OpenAI;

  constructor() {
    this.client = new OpenAI({
      baseURL: config.OPENAI_BASE_URL,
      apiKey: config.OPENAI_API_KEY ?? "",
    });
  }

  async chat(prompt: string, options: LlmChatOptions = {}): Promise<LlmChatResult> {
    const start = Date.now();
    let lastError: unknown;

    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        await sleep(2000);
      }
      try {
        const completion = await this.client.chat.completions.create({
          model: config.OPENAI_MODEL,
          messages: [{ role: "user", content: prompt }],
          temperature: options.temperature ?? 0,
          max_tokens: options.maxTokens ?? 2000,
          response_format:
            options.responseFormat === "json_object"
              ? { type: "json_object" }
              : { type: "text" },
        });

        const content = completion.choices[0]?.message.content ?? "";
        const usage = {
          promptTokens: completion.usage?.prompt_tokens ?? 0,
          completionTokens: completion.usage?.completion_tokens ?? 0,
        };

        logger.info(
          {
            operation: "llm.chat",
            provider: "openai",
            model: config.OPENAI_MODEL,
            durationMs: Date.now() - start,
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
          },
          "LLM chat completed"
        );

        return { content, usage };
      } catch (error) {
        lastError = error;
        // Only retry on 429 / 5xx
        const status =
          typeof error === "object" &&
          error !== null &&
          "status" in error
            ? (error as { status: number }).status
            : 0;
        if (attempt === 0 && (status === 429 || status >= 500)) {
          logger.warn(
            { operation: "llm.chat", provider: "openai", status, attempt },
            "LLM call failed, retrying"
          );
          continue;
        }
        break;
      }
    }

    logger.error(
      {
        operation: "llm.chat",
        provider: "openai",
        durationMs: Date.now() - start,
        error: String(lastError),
      },
      "LLM chat failed"
    );
    throw new LlmError(String(lastError), "openai");
  }
}

// ─── Gemini Adapter ───────────────────────────────────────────────────────────

class GeminiAdapter implements LlmClient {
  private readonly client: GoogleGenerativeAI;

  constructor() {
    this.client = new GoogleGenerativeAI(config.GEMINI_API_KEY ?? "");
  }

  async chat(prompt: string, options: LlmChatOptions = {}): Promise<LlmChatResult> {
    const start = Date.now();
    let lastError: unknown;

    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        await sleep(2000);
      }
      try {
        const model = this.client.getGenerativeModel({
          model: config.GEMINI_MODEL,
        });

        const result = await model.generateContent({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: options.temperature ?? 0,
            maxOutputTokens: options.maxTokens ?? 2000,
            responseMimeType:
              options.responseFormat === "json_object"
                ? "application/json"
                : "text/plain",
          },
        });

        const content = result.response.text();
        const usage = {
          promptTokens: result.response.usageMetadata?.promptTokenCount ?? 0,
          completionTokens:
            result.response.usageMetadata?.candidatesTokenCount ?? 0,
        };

        logger.info(
          {
            operation: "llm.chat",
            provider: "gemini",
            model: config.GEMINI_MODEL,
            durationMs: Date.now() - start,
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
          },
          "LLM chat completed"
        );

        return { content, usage };
      } catch (error) {
        lastError = error;
        if (attempt === 0) {
          logger.warn(
            { operation: "llm.chat", provider: "gemini", attempt },
            "Gemini call failed, retrying"
          );
          continue;
        }
        break;
      }
    }

    logger.error(
      {
        operation: "llm.chat",
        provider: "gemini",
        durationMs: Date.now() - start,
        error: String(lastError),
      },
      "Gemini chat failed"
    );
    throw new LlmError(String(lastError), "gemini");
  }
}

// ─── Factory ──────────────────────────────────────────────────────────────────

function createLlmClient(): LlmClient {
  if (config.OPENAI_API_KEY) {
    return new OpenAiCompatAdapter();
  }
  return new GeminiAdapter();
}

/**
 * Singleton LLM client. Uses OpenAI-compat primary if OPENAI_API_KEY is set,
 * otherwise falls back to Gemini.
 */
export const llmClient: LlmClient = createLlmClient();
