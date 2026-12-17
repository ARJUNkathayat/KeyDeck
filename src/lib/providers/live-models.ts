import { getProviderConfig } from "@/lib/providers/registry";
import type { DecryptedKeyEntry, ModelSpec, ProviderId } from "@/types/domain";

const CACHE_TTL_MS = 10 * 60_000;
const modelCache = new Map<
  ProviderId,
  { models: ModelSpec[]; fetchedAt: number; withKey: boolean }
>();

export function invalidateLiveModelsCache(provider?: ProviderId): void {
  if (provider) {
    modelCache.delete(provider);
  } else {
    modelCache.clear();
  }
}

export async function getLiveModelsForProvider(
  provider: ProviderId,
  apiKey?: string,
  forceRefresh = false
): Promise<{ models: ModelSpec[]; source: "live" | "defaults"; error?: string }> {
  const hasKey = Boolean(apiKey?.trim());
  const cached = modelCache.get(provider);

  if (
    !forceRefresh &&
    cached &&
    Date.now() - cached.fetchedAt < CACHE_TTL_MS &&
    (!hasKey || cached.withKey || provider === "openrouter")
  ) {
    return { models: cached.models, source: cached.withKey || provider === "openrouter" ? "live" : "defaults" };
  }

  const defaults = getProviderConfig(provider).defaultModels;
  if (!hasKey && provider !== "openrouter") {
    return { models: defaults, source: "defaults" };
  }

  try {
    const res = hasKey
      ? await fetch("/api/models", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-byok-key": apiKey!.trim(),
          },
          body: JSON.stringify({ provider }),
        })
      : await fetch(`/api/models?provider=${encodeURIComponent(provider)}`);

    if (!res.ok) {
      return { models: defaults, source: "defaults" };
    }
    const data = (await res.json()) as {
      models?: ModelSpec[];
      source?: "live" | "defaults";
      error?: string;
    };
    const models = data.models?.length ? data.models : defaults;
    const source = data.source ?? (hasKey ? "live" : "defaults");

    if (source === "live") {
      modelCache.set(provider, { models, fetchedAt: Date.now(), withKey: hasKey });
    }
    return { models, source, error: data.error };
  } catch {
    return { models: defaults, source: "defaults" };
  }
}

export async function loadModelsForConfiguredKeys(
  entries: DecryptedKeyEntry[],
  forceRefresh = false
): Promise<Partial<Record<ProviderId, ModelSpec[]>>> {
  const activeProviders = new Map<ProviderId, string>();
  for (const entry of entries) {
    if (!entry.record.enabled) continue;
    if (!activeProviders.has(entry.record.provider)) {
      activeProviders.set(entry.record.provider, entry.apiKey);
    }
  }

  const results: Partial<Record<ProviderId, ModelSpec[]>> = {};
  await Promise.all(
    Array.from(activeProviders.entries()).map(async ([provider, apiKey]) => {
      const res = await getLiveModelsForProvider(provider, apiKey, forceRefresh);
      results[provider] = res.models;
    })
  );
  return results;
}

export function getCachedModelSpec(
  provider: ProviderId,
  modelId: string
): ModelSpec | undefined {
  return modelCache.get(provider)?.models.find((m) => m.id === modelId);
}
