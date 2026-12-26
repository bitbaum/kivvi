import type { AIModel } from "../types";
import { freeChain } from "@bitbaum/ai-kit";
import { OpenAICompatibleProvider } from "./openai-compatible";

export class OpenRouterProvider extends OpenAICompatibleProvider {
  id = "openrouter";
  name = "OpenRouter";
  type = "openrouter" as const;

  // Free and cheap models available on OpenRouter
  models: AIModel[] = [
    // Free models. Both ids and both context windows come from OpenRouter's
    // live catalogue on 2026-08-27; pricing.prompt reads 0 for each, which is
    // what makes the `:free` suffix true rather than merely present.
    // `nvidia/nemotron-3-super-120b-a12b:free` led this list until OpenRouter
    // retired its free tier on 2026-12-08: OPENROUTER_FALLBACK_MODEL is the
    // first free entry, so every Groq failure fell back onto a 404. The test
    // "every free id is in ai-kit's free chain" now catches the next one.
    {
      id: "nvidia/nemotron-3.5-lightning:free",
      name: "Nemotron 3.5 Lightning (Free)",
      contextWindow: 1000000,
      supportsTools: true,
      // Replaces `google/gemini-2.0-flash-001`, which is retired. That entry
      // claimed vision and was the only one here that did; no FREE replacement
      // was verified to accept image input, so this does not claim it. Nothing
      // in Kivvi reads `supportsVision` today, so the honest value costs
      // nothing — and a false `true` would cost a confusing runtime failure.
      supportsVision: false,
      // It was also the only PAID id in the free section, which is how a
      // free-tier fallback quietly becomes a bill.
      costPer1kInput: 0,
      costPer1kOutput: 0,
    },
    // Very cheap models with better capabilities
    {
      id: "deepseek/deepseek-chat",
      name: "DeepSeek Chat",
      contextWindow: 64000,
      supportsTools: true,
      supportsVision: false,
      costPer1kInput: 0.00014,
      costPer1kOutput: 0.00028,
    },
    {
      id: "qwen/qwen-2.5-72b-instruct",
      name: "Qwen 2.5 72B",
      contextWindow: 131072,
      supportsTools: true,
      supportsVision: false,
      costPer1kInput: 0.00035,
      costPer1kOutput: 0.0004,
    },
  ];

  // The vendor's address has one home: the shared AI package.
  protected baseUrl = freeChain("KIVVI").find((p) => p.id === "openrouter")!.baseUrl;
  private apiKey: string;

  constructor(apiKey: string) {
    super();
    this.apiKey = apiKey;
  }

  protected getHeaders(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.apiKey}`,
      "HTTP-Referer": "https://kivvi.app",
      "X-Title": "Kivvi ERP",
    };
  }
}
