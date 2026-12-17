import type { ProxyStreamRequest } from "@/lib/validation/schemas";
import type { NormalizedStreamEvent, ProviderId } from "@/types/domain";

export interface UpstreamRequestSpec {
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface ProviderAdapter {
  readonly id: ProviderId | "openai-compat";
  buildStreamRequest(
    provider: ProviderId,
    apiKey: string,
    payload: ProxyStreamRequest
  ): UpstreamRequestSpec;
  buildVerifyRequest(
    provider: ProviderId,
    apiKey: string,
    model?: string
  ): { url: string; method: "GET" | "POST"; headers: Record<string, string>; body?: string };
  parseSseDataLine(data: string): NormalizedStreamEvent[];
}
