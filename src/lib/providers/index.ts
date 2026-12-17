import { geminiAdapter } from "@/lib/providers/gemini";
import { openAiCompatAdapter } from "@/lib/providers/openai-compat";
import { getProviderConfig } from "@/lib/providers/registry";
import type { ProviderAdapter } from "@/lib/providers/types";
import type { ProviderId } from "@/types/domain";

export function getProviderAdapter(provider: ProviderId): ProviderAdapter {
  const cfg = getProviderConfig(provider);
  return cfg.protocol === "gemini" ? geminiAdapter : openAiCompatAdapter;
}
