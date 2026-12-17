import { getProviderConfig } from "@/lib/providers/registry";
import type { ProviderAdapter, UpstreamRequestSpec } from "@/lib/providers/types";
import type { ProxyStreamRequest } from "@/lib/validation/schemas";
import type { NormalizedStreamEvent, ProviderId } from "@/types/domain";

interface GeminiChunk {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
    finishReason?: string;
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

export const geminiAdapter: ProviderAdapter = {
  id: "gemini",

  buildStreamRequest(
    _provider: ProviderId,
    apiKey: string,
    payload: ProxyStreamRequest
  ): UpstreamRequestSpec {
    const cfg = getProviderConfig("gemini");
    const systemParts: string[] = [];
    type GeminiPart =
      | { text: string }
      | { inlineData: { mimeType: string; data: string } };
    const contents: Array<{ role: "user" | "model"; parts: GeminiPart[] }> = [];

    for (const msg of payload.messages) {
      if (msg.role === "system") {
        systemParts.push(msg.content);
        continue;
      }
      const parts: GeminiPart[] = [{ text: msg.content }];
      if (msg.images && msg.images.length > 0 && msg.role === "user") {
        for (const dataUrl of msg.images) {
          const match = /^data:(image\/[a-zA-Z+]+);base64,(.+)$/.exec(dataUrl);
          if (match) {
            parts.push({
              inlineData: {
                mimeType: match[1],
                data: match[2],
              },
            });
          }
        }
      }
      contents.push({
        role: msg.role === "assistant" ? "model" : "user",
        parts,
      });
    }

    const bodyObj: Record<string, unknown> = {
      contents,
    };

    if (systemParts.length > 0) {
      bodyObj.systemInstruction = {
        parts: [{ text: systemParts.join("\n\n") }],
      };
    }

    const generationConfig: Record<string, unknown> = {};
    if (typeof payload.temperature === "number") {
      generationConfig.temperature = payload.temperature;
    }
    if (typeof payload.maxTokens === "number") {
      generationConfig.maxOutputTokens = payload.maxTokens;
    }
    if (Object.keys(generationConfig).length > 0) {
      bodyObj.generationConfig = generationConfig;
    }

    const encodedModel = encodeURIComponent(payload.model);
    return {
      url: `${cfg.baseUrl}/models/${encodedModel}:streamGenerateContent?alt=sse`,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(bodyObj),
    };
  },

  buildVerifyRequest(_provider: ProviderId, apiKey: string) {
    const cfg = getProviderConfig("gemini");
    return {
      url: `${cfg.baseUrl}/models?pageSize=5`,
      method: "GET" as const,
      headers: {
        "x-goog-api-key": apiKey,
      },
    };
  },

  parseSseDataLine(data: string): NormalizedStreamEvent[] {
    if (data === "[DONE]") {
      return [{ type: "done" }];
    }

    try {
      const parsed = JSON.parse(data) as GeminiChunk;
      if (parsed.error) {
        return [
          {
            type: "error",
            status: parsed.error.code ?? 502,
            message: parsed.error.message ?? "Gemini streaming error",
            code: parsed.error.status,
          },
        ];
      }

      const events: NormalizedStreamEvent[] = [];
      const candidate = parsed.candidates?.[0];
      const parts = candidate?.content?.parts ?? [];
      for (const part of parts) {
        if (typeof part.text === "string" && part.text.length > 0) {
          events.push({ type: "delta", text: part.text });
        }
      }
      if (candidate?.finishReason && candidate.finishReason !== "FINISH_REASON_UNSPECIFIED") {
        events.push({ type: "done", finishReason: candidate.finishReason });
      }
      return events;
    } catch {
      return [];
    }
  },
};
