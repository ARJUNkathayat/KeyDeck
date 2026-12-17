import { getProviderAdapter } from "@/lib/providers";
import { getProviderConfig, isVisionCapableModel } from "@/lib/providers/registry";
import { classifyProviderError, sanitizeErrorText } from "@/lib/router/error-classifier";
import {
  checkSlidingWindowRateLimit,
  createRateLimitResponse,
  getClientIp,
} from "@/lib/router/server-rate-limit";
import { ProviderIdSchema } from "@/lib/validation/schemas";
import type { ModelSpec, ProviderId } from "@/types/domain";

export const runtime = "edge";

interface OpenAICompatModelsResponse {
  data?: Array<{
    id?: string;
    name?: string;
    active?: boolean;
    context_length?: number;
    context_window?: number;
    max_completion_tokens?: number;
  }>;
}

interface GeminiModelsResponse {
  models?: Array<{
    name?: string;
    displayName?: string;
    inputTokenLimit?: number;
    outputTokenLimit?: number;
    supportedGenerationMethods?: string[];
  }>;
}

const NON_CHAT_MODEL_RE =
  /(whisper|tts|orpheus|guard|safeguard|embed|embedding|moderation|rerank|dall-e|imagen|veo|audio|speech|transcribe|robotics|computer-use|aqa)/i;

function scoreChatModel(id: string, contextWindow = 0): number {
  const lower = id.toLowerCase();
  let score = 0;

  // Prefer flagship / strong reasoning & general-purpose instruction models
  if (lower === "openrouter/free") score += 10_000;
  if (lower.includes("llama-4") || lower.includes("maverick") || lower.includes("scout")) score += 900;
  if (lower.includes("gpt-oss-120b") || lower.includes("120b")) score += 880;
  if (lower.includes("70b") || lower.includes("72b")) score += 850;
  if (lower.includes("kimi-k2") || lower.includes("qwen3") || lower.includes("qwen-")) score += 820;
  if (lower.includes("gemini-2.5-flash") && !lower.includes("lite")) score += 860;
  if (lower.includes("gemini-2.5-flash-lite") || lower.includes("gemini-2.0-flash")) score += 800;
  if (lower.includes("gemma-4-31b") || lower.includes("32b") || lower.includes("27b")) score += 760;
  if (lower.includes("mistral-large") || lower.includes("mistral-small")) score += 740;
  if (lower.includes("gpt-oss-20b") || lower.includes("24b") || lower.includes("26b")) score += 700;
  if (lower.includes("8b") || lower.includes("9b") || lower.includes("7b")) score += 450;

  // Deprioritize niche / regional / compound-mini / tiny models as primary defaults
  if (lower.includes("allam")) score -= 400;
  if (lower.includes("1.7b") || lower.includes("1b") || lower.includes("3b")) score -= 300;
  if (lower.includes("compound")) score -= 100;

  // Slight tie-breaker for larger context windows
  score += Math.min(50, Math.floor(contextWindow / 10_000));
  return score;
}

function normalizeProviderModels(
  provider: ProviderId,
  raw: unknown
): ModelSpec[] {
  if (provider === "gemini") {
    const data = raw as GeminiModelsResponse;
    return (data.models ?? [])
      .filter(
        (m) =>
          m.name &&
          m.supportedGenerationMethods?.includes("generateContent") &&
          !NON_CHAT_MODEL_RE.test(m.name)
      )
      .map((m) => {
        const id = (m.name ?? "").replace(/^models\//, "");
        return {
          id,
          name: m.displayName ?? id,
          contextWindow: m.inputTokenLimit ?? 1_000_000,
          maxOutputTokens: Math.min(m.outputTokenLimit ?? 8_192, 8_192),
          supportsVision: isVisionCapableModel("gemini", id),
        };
      })
      .slice(0, 30);
  }

  const data = raw as OpenAICompatModelsResponse;
  const rows = (data.data ?? []).filter((m) => m.active !== false);

  if (provider === "openrouter") {
    const freeRows = rows.filter(
      (m) => m.id === "openrouter/free" || m.id?.endsWith(":free")
    );
    freeRows.sort((a, b) => {
      if (a.id === "openrouter/free") return -1;
      if (b.id === "openrouter/free") return 1;
      return (b.context_length ?? 0) - (a.context_length ?? 0);
    });
    return freeRows.slice(0, 30).map((m) => ({
      id: m.id!,
      name: m.name ?? m.id!,
      contextWindow: m.context_length ?? m.context_window ?? 65_536,
      maxOutputTokens: 8_192,
      supportsVision: isVisionCapableModel("openrouter", m.id!),
    }));
  }

  return rows
    .filter((m) => m.id && !NON_CHAT_MODEL_RE.test(m.id))
    .map((m) => ({
      id: m.id!,
      name: m.name ?? m.id!,
      contextWindow: m.context_window ?? m.context_length ?? 65_536,
      maxOutputTokens: Math.min(m.max_completion_tokens ?? 8_192, 8_192),
      supportsVision: isVisionCapableModel(provider, m.id!),
    }))
    .sort((a, b) => {
      const diff =
        scoreChatModel(b.id, b.contextWindow) -
        scoreChatModel(a.id, a.contextWindow);
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    })
    .slice(0, 40);
}

export async function GET(req: Request): Promise<Response> {
  const ip = getClientIp(req);
  const rl = checkSlidingWindowRateLimit({
    key: `models:get:${ip}`,
    limit: 30,
    windowMs: 60_000,
  });
  if (!rl.allowed) {
    return createRateLimitResponse(rl);
  }

  const { searchParams } = new URL(req.url);
  const parsed = ProviderIdSchema.safeParse(searchParams.get("provider"));
  if (!parsed.success) {
    return Response.json({ error: "Invalid provider" }, { status: 400 });
  }
  const provider = parsed.data;
  const cfg = getProviderConfig(provider);

  if (provider !== "openrouter") {
    return Response.json(
      { models: cfg.defaultModels, source: "defaults" },
      { status: 200, headers: { "Cache-Control": "public, max-age=300" } }
    );
  }

  try {
    const res = await fetch(`${cfg.baseUrl}/models`, {
      signal: req.signal,
    });
    if (!res.ok) {
      return Response.json({ models: cfg.defaultModels, source: "defaults" }, { status: 200 });
    }
    const json = await res.json();
    const models = normalizeProviderModels("openrouter", json);
    return Response.json(
      { models: models.length > 0 ? models : cfg.defaultModels, source: "live" },
      { status: 200, headers: { "Cache-Control": "public, max-age=300" } }
    );
  } catch {
    return Response.json({ models: cfg.defaultModels, source: "defaults" }, { status: 200 });
  }
}

export async function POST(req: Request): Promise<Response> {
  const apiKey = req.headers.get("x-byok-key")?.trim();
  const body = (await req.json().catch(() => ({}))) as { provider?: unknown };
  const parsed = ProviderIdSchema.safeParse(body.provider);
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid provider" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const provider = parsed.data;
  const cfg = getProviderConfig(provider);

  if (!apiKey && provider !== "openrouter") {
    return Response.json(
      { models: cfg.defaultModels, source: "defaults" },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  const adapter = getProviderAdapter(provider);
  const spec = adapter.buildVerifyRequest(provider, apiKey ?? "");

  try {
    const res = await fetch(spec.url, {
      method: spec.method,
      headers: apiKey ? spec.headers : {},
      signal: req.signal,
    });
    if (!res.ok) {
      const rawErr = await res.text().catch(() => "");
      const classified = classifyProviderError(
        provider,
        res.status,
        sanitizeErrorText(rawErr)
      );
      return Response.json(
        {
          models: cfg.defaultModels,
          source: "defaults",
          error: classified.userMessage,
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }
    const json = await res.json();
    const models = normalizeProviderModels(provider, json);
    return Response.json(
      {
        models: models.length > 0 ? models : cfg.defaultModels,
        source: models.length > 0 ? "live" : "defaults",
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? sanitizeErrorText(err.message) : "Connection failed";
    return Response.json(
      { models: cfg.defaultModels, source: "defaults", error: msg },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
}
