import { getProviderConfig } from "@/lib/providers/registry";
import type { ProviderAdapter, UpstreamRequestSpec } from "@/lib/providers/types";
import type { ProxyStreamRequest } from "@/lib/validation/schemas";
import type { NormalizedStreamEvent, ProviderId } from "@/types/domain";

interface OpenAIChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
    };
    finish_reason?: string | null;
  }>;
  error?: {
    message?: string;
    code?: string | number;
    status?: number;
  };
}

export const openAiCompatAdapter: ProviderAdapter = {
  id: "openai-compat",

  buildStreamRequest(
    provider: ProviderId,
    apiKey: string,
    payload: ProxyStreamRequest
  ): UpstreamRequestSpec {
    const cfg = getProviderConfig(provider);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    };

    if (provider === "openrouter") {
      headers["HTTP-Referer"] = "https://byok-chat.local";
      headers["X-Title"] = "BYOK Chat";
    }

    const serializedMessages = payload.messages.map((m) => {
      if (m.images && m.images.length > 0 && m.role === "user") {
        return {
          role: m.role,
          content: [
            { type: "text", text: m.content },
            ...m.images.map((url) => ({
              type: "image_url",
              image_url: { url },
            })),
          ],
        };
      }
      return { role: m.role, content: m.content };
    });

    const bodyObj: Record<string, unknown> = {
      model: payload.model,
      messages: serializedMessages,
      stream: true,
    };

    if (typeof payload.temperature === "number") {
      bodyObj.temperature = payload.temperature;
    }
    if (typeof payload.maxTokens === "number") {
      bodyObj.max_tokens = payload.maxTokens;
    }

    return {
      url: `${cfg.baseUrl}/chat/completions`,
      headers,
      body: JSON.stringify(bodyObj),
    };
  },

  buildVerifyRequest(provider: ProviderId, apiKey: string) {
    const cfg = getProviderConfig(provider);
    return {
      url: `${cfg.baseUrl}/models`,
      method: "GET" as const,
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    };
  },

  parseSseDataLine(data: string): NormalizedStreamEvent[] {
    if (data === "[DONE]") {
      return [{ type: "done" }];
    }

    try {
      const parsed = JSON.parse(data) as OpenAIChunk;
      if (parsed.error) {
        return [
          {
            type: "error",
            status: parsed.error.status ?? 502,
            message: parsed.error.message ?? "Upstream streaming error",
            code: parsed.error.code ? String(parsed.error.code) : undefined,
          },
        ];
      }

      const events: NormalizedStreamEvent[] = [];
      const choice = parsed.choices?.[0];
      const thinkingText =
        choice?.delta?.reasoning_content ?? choice?.delta?.reasoning;
      if (typeof thinkingText === "string" && thinkingText.length > 0) {
        events.push({ type: "thinking", text: thinkingText });
      }
      const deltaText = choice?.delta?.content;
      if (typeof deltaText === "string" && deltaText.length > 0) {
        events.push({ type: "delta", text: deltaText });
      }
      if (choice?.finish_reason) {
        events.push({ type: "done", finishReason: choice.finish_reason });
      }
      return events;
    } catch {
      return [];
    }
  },
};
