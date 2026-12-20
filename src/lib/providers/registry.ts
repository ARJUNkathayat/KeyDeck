import type { ModelSpec, ProviderConfig, ProviderId } from "@/types/domain";

export const PROVIDER_CONFIGS: Record<ProviderId, ProviderConfig> = {
  groq: {
    id: "groq",
    name: "Groq",
    protocol: "openai-compat",
    baseUrl: "https://api.groq.com/openai/v1",
    docsUrl: "https://console.groq.com/keys",
    keyPlaceholder: "gsk_...",
    defaultModels: [
      {
        id: "llama-3.3-70b-versatile",
        name: "Llama 3.3 70B Versatile",
        contextWindow: 131_072,
        maxOutputTokens: 8_192,
        notes: "Strong general reasoning & fast",
      },
      {
        id: "llama-3.1-8b-instant",
        name: "Llama 3.1 8B Instant",
        contextWindow: 131_072,
        maxOutputTokens: 8_192,
        notes: "High RPM/TPM fallback",
      },
      {
        id: "qwen/qwen3-32b",
        name: "Qwen 3 32B",
        contextWindow: 131_072,
        maxOutputTokens: 8_192,
      },
      {
        id: "meta-llama/llama-4-scout-17b-16e-instruct",
        name: "Llama 4 Scout 17B",
        contextWindow: 131_072,
        maxOutputTokens: 8_192,
      },
      {
        id: "allam-2-7b",
        name: "ALLaM 2 7B",
        contextWindow: 4_096,
        maxOutputTokens: 2_048,
      },
    ],
  },
  gemini: {
    id: "gemini",
    name: "Gemini AI Studio",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    docsUrl: "https://aistudio.google.com/apikey",
    keyPlaceholder: "AIza...",
    defaultModels: [
      {
        id: "gemini-3.5-flash-lite",
        name: "Gemini 3.5 Flash-Lite",
        contextWindow: 1_000_000,
        maxOutputTokens: 8_192,
        supportsVision: true,
        notes: "Current default free-tier fast model + vision",
      },
      {
        id: "gemini-2.5-flash",
        name: "Gemini 2.5 Flash",
        contextWindow: 1_000_000,
        maxOutputTokens: 8_192,
        supportsVision: true,
        notes: "Huge context + top-tier vision for diagrams & formulas",
      },
      {
        id: "gemini-2.0-flash",
        name: "Gemini 2.0 Flash",
        contextWindow: 1_000_000,
        maxOutputTokens: 8_192,
        supportsVision: true,
      },
    ],
  },
  cerebras: {
    id: "cerebras",
    name: "Cerebras",
    protocol: "openai-compat",
    baseUrl: "https://api.cerebras.ai/v1",
    docsUrl: "https://cloud.cerebras.ai/",
    keyPlaceholder: "csk-...",
    defaultModels: [
      {
        id: "llama-3.3-70b",
        name: "Llama 3.3 70B",
        contextWindow: 65_536,
        maxOutputTokens: 8_192,
        notes: "Ultra-fast inference",
      },
      {
        id: "llama3.1-8b",
        name: "Llama 3.1 8B",
        contextWindow: 65_536,
        maxOutputTokens: 8_192,
      },
    ],
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    protocol: "openai-compat",
    baseUrl: "https://openrouter.ai/api/v1",
    docsUrl: "https://openrouter.ai/keys",
    keyPlaceholder: "sk-or-v1-...",
    defaultModels: [
      {
        id: "openrouter/free",
        name: "OpenRouter Free Auto-Router",
        contextWindow: 200_000,
        maxOutputTokens: 8_192,
        notes: "Automatically picks an available free model",
      },
      {
        id: "google/gemma-4-31b-it:free",
        name: "Gemma 4 31B IT (Free)",
        contextWindow: 262_144,
        maxOutputTokens: 8_192,
        supportsVision: true,
      },
      {
        id: "google/gemma-4-26b-a4b-it:free",
        name: "Gemma 4 26B A4B (Free)",
        contextWindow: 262_144,
        maxOutputTokens: 8_192,
        supportsVision: true,
      },
      {
        id: "nvidia/nemotron-3.5-lightning:free",
        name: "NVIDIA Nemotron 3.5 Lightning (Free)",
        contextWindow: 262_144,
        maxOutputTokens: 8_192,
      },
      {
        id: "nvidia/nemotron-3-ultra-550b-a55b:free",
        name: "NVIDIA Nemotron 3 Ultra (Free)",
        contextWindow: 262_144,
        maxOutputTokens: 8_192,
      },
    ],
  },
  mistral: {
    id: "mistral",
    name: "Mistral",
    protocol: "openai-compat",
    baseUrl: "https://api.mistral.ai/v1",
    docsUrl: "https://console.mistral.ai/api-keys/",
    keyPlaceholder: "...",
    defaultModels: [
      {
        id: "mistral-small-latest",
        name: "Mistral Small Latest",
        contextWindow: 32_768,
        maxOutputTokens: 4_096,
      },
      {
        id: "open-mistral-nemo",
        name: "Mistral Nemo",
        contextWindow: 128_000,
        maxOutputTokens: 4_096,
      },
    ],
  },
};

export const PROVIDER_ORDER: ProviderId[] = [
  "groq",
  "gemini",
  "cerebras",
  "mistral",
  "openrouter",
];

export function getProviderConfig(provider: ProviderId): ProviderConfig {
  return PROVIDER_CONFIGS[provider];
}

export function isVisionCapableModel(provider: ProviderId, modelId: string): boolean {
  if (provider === "gemini") {
    return !modelId.toLowerCase().includes("gemma-2");
  }
  const lower = modelId.toLowerCase();
  return (
    lower.includes("vision") ||
    lower.includes("-vl") ||
    lower.includes("llama-4") ||
    lower.includes("gemma-4") ||
    lower.includes("pixtral") ||
    lower.includes("omni")
  );
}

export function getModelSpec(provider: ProviderId, modelId?: string): ModelSpec {
  const cfg = PROVIDER_CONFIGS[provider];
  if (modelId) {
    const found = cfg.defaultModels.find((m) => m.id === modelId);
    if (found) return found;
    return {
      id: modelId,
      name: modelId,
      contextWindow: 32_768,
      maxOutputTokens: 4_096,
      supportsVision: isVisionCapableModel(provider, modelId),
    };
  }
  return cfg.defaultModels[0];
}
