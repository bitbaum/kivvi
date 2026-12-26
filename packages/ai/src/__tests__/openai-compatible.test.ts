/**
 * The OpenAI-compatible providers ask through `@bitbaum/ai-kit`. These pin the
 * two things this class still owns: translating a streamed answer into
 * Kivvi's chunks, and saying which of its models cost money, so that the
 * fleet's money rule refuses them before a request is made.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GroqProvider } from "../providers/groq";
import { OpenRouterProvider } from "../providers/openrouter";
import { XaiProvider } from "../providers/xai";
import { chatWithFallback } from "../providers";
import type { StreamChunk } from "../types";

let fetchMock: ReturnType<typeof vi.fn>;

function sse(events: unknown[]): Response {
  const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const delta = (d: unknown, finish: string | null = null) => ({
  id: "c1",
  model: "openai/gpt-oss-120b",
  choices: [{ index: 0, delta: d, finish_reason: finish }],
});

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("AI_PAID_OK", "");
  vi.stubEnv("AI_PAID_DISABLED", "");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function chunks(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const all: StreamChunk[] = [];
  for await (const chunk of stream) all.push(chunk);
  return all;
}

describe("a streamed answer", () => {
  it("arrives as text, then one opened, filled and closed tool call, then done", async () => {
    fetchMock.mockResolvedValue(
      sse([
        delta({ content: "Ich schaue nach." }),
        delta({
          tool_calls: [
            { index: 0, id: "call_1", function: { name: "find_invoice", arguments: "" } },
          ],
        }),
        delta({ tool_calls: [{ index: 0, function: { arguments: '{"number":' } }] }),
        delta({ tool_calls: [{ index: 0, function: { arguments: '"R-12"}' } }] }),
        delta({}, "tool_calls"),
      ]),
    );

    const got = await chunks(
      new GroqProvider("test-key").streamChat({
        model: "openai/gpt-oss-120b",
        messages: [{ role: "user", content: "Rechnung R-12?" }],
      }),
    );

    expect(got.map((c) => c.type)).toEqual([
      "text",
      "tool_call_start",
      "tool_call_delta",
      "tool_call_delta",
      "tool_call_end",
      "done",
    ]);
    expect(got[0].content).toBe("Ich schaue nach.");
    expect(got[1].toolCall).toEqual({ id: "call_1", name: "find_invoice" });
    expect(
      got
        .filter((c) => c.type === "tool_call_delta")
        .map((c) => c.content)
        .join(""),
    ).toBe('{"number":"R-12"}');

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-key");
  });
});

describe("the money rule", () => {
  it("refuses a model this provider lists with a price, before any request", async () => {
    const paid = new OpenRouterProvider("test-key");
    await expect(
      paid.chat({ model: "deepseek/deepseek-chat", messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toThrow(/paid/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses xAI, which bills for every call", async () => {
    await expect(
      new XaiProvider("test-key").chat({ messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toThrow(/paid/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks a paid model on a company's own key: it pays for itself", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ choices: [{ message: { content: "hi" } }], model: "grok-3-mini" }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const { response, providerId } = await chatWithFallback(
      {},
      { messages: [{ role: "user", content: "hi" }] },
      { type: "xai", apiKey: "their-own-key", model: "grok-3-mini", ownKey: true },
    );
    expect(providerId).toBe("xai");
    expect(response.content).toBe("hi");
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://api.x.ai/v1/chat/completions");
  });

  it("leaves xAI out of the fallback chain and says why", async () => {
    await expect(
      chatWithFallback(
        { XAI_API_KEY: "test-key" },
        { messages: [{ role: "user", content: "hi" }] },
      ),
    ).rejects.toThrow(/xai: skipped \(paid/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
