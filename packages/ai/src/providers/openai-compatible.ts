import {
  complete,
  completeStream,
  type ChatMessage,
  type CompleteOptions,
  type Link,
} from "@bitbaum/ai-kit";
import { toolParametersJsonSchema } from "./tool-schema";
import type {
  AIProvider,
  AIModel,
  ChatRequest,
  ChatResponse,
  Message,
  StreamChunk,
  Tool,
  ToolCall,
} from "../types";

/** The name the key travels under inside one call; never read from the real environment. */
const KEY_NAME = "KIVVI_PROVIDER_KEY";
// A turn with tools and 4096 tokens of answer: longer than the package's 30 s default.
const TURN_TIMEOUT_MS = 60_000;

/**
 * Abstract base class for OpenAI-compatible API providers.
 * Shared by OpenRouter, xAI (Grok), and any future OpenAI-compatible provider.
 *
 * The requests themselves are `@bitbaum/ai-kit`'s (`complete`, `completeStream`):
 * this class says who is asked and translates the answer into Kivvi's types.
 */
export abstract class OpenAICompatibleProvider implements AIProvider {
  abstract id: string;
  abstract name: string;
  abstract type: "cloud" | "self-hosted" | "openrouter";
  abstract models: AIModel[];

  protected abstract baseUrl: string;

  /** The key is the company's own (`ProviderConfig.ownKey`): it pays for itself. */
  ownKey = false;
  protected abstract getHeaders(): Record<string, string>;

  /**
   * Validate the API key by making a lightweight request.
   * Throws if the key is invalid or the service is unreachable.
   */
  async validateConnection(): Promise<void> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetch(`${this.baseUrl}/models`, {
        headers: this.getHeaders(),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(
          `${this.name}: API key invalid (${response.status}${text ? ": " + text.slice(0, 100) : ""})`,
        );
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith(this.name)) {
        throw error;
      }
      throw new Error(`${this.name}: unreachable`);
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * This provider and one of its models, described the way the shared AI
   * package describes a vendor.
   *
   * `paid` is what makes the fleet's money rule apply here (decided
   * 2026-12-26: Kivvi asks free models only until somebody pays). A model this
   * provider lists with a price, and a routed id without `:free`, are paid;
   * the package then refuses them unless the app is opted in, with a sentence
   * that says so. Vendors that always bill (xAI) the package knows by address.
   */
  private link(model: string): Link {
    const known = this.models.find((m) => m.id === model);
    const priced = (known?.costPer1kInput ?? 0) > 0 || (known?.costPer1kOutput ?? 0) > 0;
    const routedPaid =
      this.type === "openrouter" && !model.endsWith(":free") && model !== "openrouter/free";
    return {
      provider: {
        id: this.id,
        baseUrl: this.baseUrl,
        keyEnv: KEY_NAME,
        models: this.models.map((m) => m.id),
        dailyTokens: 0,
        ...(this.ownKey ? { byok: true } : priced || routedPaid ? { paid: true } : {}),
      },
      model,
    };
  }

  /** One request, in the package's terms: its HTTP, its time limit, its reading of failures and limits. */
  private turn(request: ChatRequest): CompleteOptions & { messages: ChatMessage[] } {
    const { Authorization, "Content-Type": _contentType, ...extraHeaders } = this.getHeaders();
    const tools = request.tools?.map((t) => this.formatTool(t));
    return {
      messages: this.formatMessages(request.messages, request.systemPrompt) as ChatMessage[],
      app: "KIVVI",
      feature: "chat",
      chain: [this.link(request.model || this.models[0].id)],
      env: {
        ...(typeof process === "undefined" ? {} : process.env),
        [KEY_NAME]: (Authorization ?? "").replace(/^Bearer\s+/i, ""),
      },
      ...(tools?.length ? { tools } : {}),
      // Native tool calls only, as before: the engine's tool loop reads those.
      toolProtocol: "native",
      temperature: request.temperature || 0.7,
      maxTokens: request.maxTokens || 4096,
      timeoutMs: TURN_TIMEOUT_MS,
      ...(Object.keys(extraHeaders).length ? { extraHeaders } : {}),
    };
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const result = await complete(this.turn(request));
    const raw = result.raw as {
      model?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      choices?: Array<{ finish_reason?: string }>;
    } | null;
    const toolCalls: ToolCall[] = result.toolCalls.map((tc) => ({
      id: tc.id,
      name: tc.name,
      arguments: JSON.parse(tc.args || "{}"),
    }));

    // An HTTP 200 carrying no content is a FAILURE, not an answer: a caller
    // stored the empty string, showed it, or dropped to a regex fallback with
    // no error to explain why. Throwing is what lets the chain above demote
    // to the next provider. The exception is a TOOL-CALL turn, where empty
    // text is correct: the model's output is the call, not prose.
    if (result.text.trim() === "" && toolCalls.length === 0) {
      const reason = raw?.choices?.[0]?.finish_reason;
      throw new Error(
        `${this.name}: 200 with empty content — the model produced no output` +
          (reason ? ` (finish_reason: ${reason})` : ""),
      );
    }

    return {
      content: result.text,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      model: raw?.model ?? result.link.model,
      usage: {
        inputTokens: raw?.usage?.prompt_tokens || 0,
        outputTokens: raw?.usage?.completion_tokens || 0,
      },
    };
  }

  async *streamChat(request: ChatRequest): AsyncIterable<StreamChunk> {
    let hasActiveToolCall = false;
    for await (const delta of completeStream(this.turn(request))) {
      if (delta.type === "text") {
        yield { type: "text", content: delta.text };
      } else if (delta.type === "tool") {
        if (delta.name) {
          // New tool call starting: close the previous one, if any.
          if (hasActiveToolCall) yield { type: "tool_call_end" };
          hasActiveToolCall = true;
          yield { type: "tool_call_start", toolCall: { id: delta.id, name: delta.name } };
        }
        if (delta.args) yield { type: "tool_call_delta", content: delta.args };
      } else {
        if (hasActiveToolCall) {
          yield { type: "tool_call_end" };
          hasActiveToolCall = false;
        }
        yield { type: "done" };
      }
    }
  }

  protected formatMessages(
    messages: Message[],
    systemPrompt?: string,
  ): Array<{ role: string; content: string | any[] }> {
    const formatted: Array<{ role: string; content: string | any[] }> = [];

    if (systemPrompt) {
      formatted.push({ role: "system", content: systemPrompt });
    }

    for (const msg of messages) {
      if (msg.role === "system") continue;

      if (msg.role === "tool") {
        formatted.push({
          role: "tool",
          tool_call_id: msg.toolCallId,
          content: typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content),
        } as any);
        continue;
      }

      if (msg.role === "assistant" && msg.toolCalls?.length) {
        formatted.push({
          role: "assistant",
          content: (msg.content as string) || "",
          tool_calls: msg.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments),
            },
          })),
        } as any);
        continue;
      }

      formatted.push({
        role: msg.role,
        content:
          typeof msg.content === "string"
            ? msg.content
            : msg.content.map((p) =>
                p.type === "text"
                  ? { type: "text", text: p.text }
                  : { type: "image_url", image_url: { url: p.imageUrl } },
              ),
      });
    }

    return formatted;
  }

  protected formatTool(tool: Tool): any {
    const jsonSchema = toolParametersJsonSchema(tool.parameters);
    return {
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: jsonSchema,
      },
    };
  }
}
