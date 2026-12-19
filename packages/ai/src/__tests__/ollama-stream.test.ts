import { afterEach, describe, expect, it, vi } from "vitest";
import { OllamaProvider } from "../providers/ollama";

/** A response whose body arrives in exactly these pieces. */
function chunked(pieces: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const piece of pieces) controller.enqueue(encoder.encode(piece));
      controller.close();
    },
  });
  return new Response(body);
}

async function collect(pieces: string[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => chunked(pieces)),
  );
  const out = [];
  for await (const chunk of new OllamaProvider().streamChat({
    messages: [{ role: "user", content: "hi" }],
  })) {
    out.push(chunk);
  }
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Ollama stream", () => {
  it("keeps a line that a network chunk cut in half", async () => {
    const out = await collect([
      '{"message":{"content":"Hel"}}\n{"message":{"con',
      'tent":"lo"}}\n{"done":true}\n',
    ]);
    expect(out).toEqual([
      { type: "text", content: "Hel" },
      { type: "text", content: "lo" },
      { type: "done" },
    ]);
  });

  it("reads a last line that has no newline after it", async () => {
    const out = await collect(['{"message":{"content":"Hi"}}\n{"done":tr', "ue}"]);
    expect(out).toEqual([{ type: "text", content: "Hi" }, { type: "done" }]);
  });
});
