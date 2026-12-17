import { listDecryptedKeys, updateKeyRecord } from "@/lib/db/repositories";
import { buildBudgetedMessages } from "@/lib/memory/token-budgeter";
import {
  getCachedModelSpec,
  getLiveModelsForProvider,
} from "@/lib/providers/live-models";
import {
  getModelSpec,
  getProviderConfig,
  isVisionCapableModel,
  PROVIDER_ORDER,
} from "@/lib/providers/registry";
import { classifyProviderError, parseRetryAfterMs } from "@/lib/router/error-classifier";
import type {
  AnsweredByMeta,
  DecryptedKeyEntry,
  ProviderId,
} from "@/types/domain";

export interface RouteCandidate {
  provider: ProviderId;
  model: string;
  keyEntry: DecryptedKeyEntry;
}

export interface StreamChatParams {
  preferredProvider: "auto" | ProviderId;
  preferredModel?: string;
  systemPrompt: string;
  pinnedFacts: string[];
  rollingSummary?: string;
  history: Array<{
    role: "user" | "assistant" | "system";
    content: string;
    images?: string[];
  }>;
  temperature?: number;
  signal?: AbortSignal;
  onAttempt?: (info: {
    provider: ProviderId;
    model: string;
    keyLabel: string;
    attemptNumber: number;
  }) => void;
  onThinking?: (chunk: string) => void;
  onDelta: (chunk: string) => void;
}

export interface StreamChatResult {
  text: string;
  thinking?: string;
  answeredBy: AnsweredByMeta;
}

const DEFAULT_SYSTEM_PROMPT =
  "You are a concise, accurate, helpful assistant. Answer clearly using Markdown when appropriate. If you are uncertain about something, say so directly.";

// Session caches so we don't waste round-trips retrying org-blocked or model-level 429 routes
const unavailableModelsByKey = new Map<string, Set<string>>();
const modelCooldownsByKey = new Map<string, Map<string, number>>();

export function resetRouterSessionCachesForTests(): void {
  unavailableModelsByKey.clear();
  modelCooldownsByKey.clear();
}

function recordUnavailableModel(keyId: string, provider: ProviderId, model: string): void {
  let set = unavailableModelsByKey.get(keyId);
  if (!set) {
    set = new Set<string>();
    unavailableModelsByKey.set(keyId, set);
  }
  set.add(`${provider}:${model}`);
}

function isModelUnavailableForKey(
  keyId: string,
  provider: ProviderId,
  model: string
): boolean {
  return unavailableModelsByKey.get(keyId)?.has(`${provider}:${model}`) ?? false;
}

function recordModelCooldown(
  keyId: string,
  provider: ProviderId,
  model: string,
  cooldownMs: number
): void {
  if (cooldownMs <= 0) return;
  let map = modelCooldownsByKey.get(keyId);
  if (!map) {
    map = new Map<string, number>();
    modelCooldownsByKey.set(keyId, map);
  }
  map.set(`${provider}:${model}`, Date.now() + cooldownMs);
}

function isModelCoolingDownForKey(
  keyId: string,
  provider: ProviderId,
  model: string,
  now: number
): boolean {
  const map = modelCooldownsByKey.get(keyId);
  if (!map) return false;
  const until = map.get(`${provider}:${model}`);
  if (!until) return false;
  if (until <= now) {
    map.delete(`${provider}:${model}`);
    return false;
  }
  return true;
}

export async function buildCandidateQueue(
  preferredProvider: "auto" | ProviderId,
  preferredModel?: string
): Promise<RouteCandidate[]> {
  const allKeys = await listDecryptedKeys();
  const now = Date.now();
  const enabledKeys = allKeys.filter((k) => k.record.enabled);

  if (enabledKeys.length === 0) {
    return [];
  }

  const orderedProviders: ProviderId[] =
    preferredProvider === "auto"
      ? PROVIDER_ORDER
      : [
          preferredProvider,
          ...PROVIDER_ORDER.filter((p) => p !== preferredProvider),
        ];

  const queue: RouteCandidate[] = [];

  for (const provider of orderedProviders) {
    const providerKeys = enabledKeys.filter((k) => k.record.provider === provider);
    if (providerKeys.length === 0) continue;

    // Ready keys first (sorted by priority then least recently used), then shortest cooldown
    providerKeys.sort((a, b) => {
      const aCooling = (a.record.cooldownUntil ?? 0) > now;
      const bCooling = (b.record.cooldownUntil ?? 0) > now;
      if (aCooling !== bCooling) return aCooling ? 1 : -1;
      if (aCooling && bCooling) {
        return (a.record.cooldownUntil ?? 0) - (b.record.cooldownUntil ?? 0);
      }
      if (a.record.priority !== b.record.priority) {
        return a.record.priority - b.record.priority;
      }
      return (a.record.lastUsedAt ?? 0) - (b.record.lastUsedAt ?? 0);
    });

    const cfg = getProviderConfig(provider);
    const readyKeys = providerKeys.filter(
      (k) => !k.record.cooldownUntil || k.record.cooldownUntil <= now
    );
    if (readyKeys.length === 0) continue;

    const { models: liveModels, source } = await getLiveModelsForProvider(
      provider,
      readyKeys[0]?.apiKey
    );

    const candidateModelIds: string[] = [];
    const hasExplicitModel = provider === preferredProvider && Boolean(preferredModel);
    if (hasExplicitModel && preferredModel) {
      candidateModelIds.push(preferredModel);
    }

    // When live discovery succeeded, trust live models first so we don't waste retries on retired static slugs
    const pool = source === "live" ? liveModels : cfg.defaultModels;
    for (const m of pool) {
      if (!candidateModelIds.includes(m.id)) {
        candidateModelIds.push(m.id);
      }
    }
    if (source !== "live") {
      for (const m of liveModels) {
        if (!candidateModelIds.includes(m.id)) {
          candidateModelIds.push(m.id);
        }
      }
    }

    // Also include static fallback models (e.g. allam-2-7b on Groq) behind live ones in case top live entries fail permission checks
    if (source === "live") {
      for (const m of cfg.defaultModels) {
        if (!candidateModelIds.includes(m.id)) {
          candidateModelIds.push(m.id);
        }
      }
    }

    const cappedModels = candidateModelIds.slice(0, 10);
    for (const modelId of cappedModels) {
      const isExplicitlyPinned = hasExplicitModel && modelId === preferredModel;
      for (const keyEntry of readyKeys) {
        if (
          !isExplicitlyPinned &&
          (isModelUnavailableForKey(keyEntry.record.id, provider, modelId) ||
            isModelCoolingDownForKey(keyEntry.record.id, provider, modelId, now))
        ) {
          continue;
        }
        queue.push({ provider, model: modelId, keyEntry });
      }
    }
  }

  return queue;
}

export async function runRoutedChatStream(
  params: StreamChatParams
): Promise<StreamChatResult> {
  const rawQueue = await buildCandidateQueue(
    params.preferredProvider,
    params.preferredModel
  );

  if (rawQueue.length === 0) {
    const allKeys = await listDecryptedKeys();
    if (allKeys.length === 0) {
      throw new Error("No API keys configured. Add a free API key in Key Manager first.");
    }
    throw new Error(
      "All configured keys are currently disabled or cooling down after rate limits. Try again in a moment or add another key."
    );
  }

  const nonEmptyHistory = params.history.filter(
    (m) => typeof m.content === "string" && m.content.trim().length > 0
  );

  const hasImagesInTurn = nonEmptyHistory.some(
    (m) => m.images && m.images.length > 0
  );
  const queue = hasImagesInTurn
    ? [
        ...rawQueue.filter((c) => {
          const spec =
            getCachedModelSpec(c.provider, c.model) ??
            getModelSpec(c.provider, c.model);
          return spec.supportsVision || isVisionCapableModel(c.provider, c.model);
        }),
        ...rawQueue.filter((c) => {
          const spec =
            getCachedModelSpec(c.provider, c.model) ??
            getModelSpec(c.provider, c.model);
          return !(spec.supportsVision || isVisionCapableModel(c.provider, c.model));
        }),
      ]
    : rawQueue;

  const attempts: AnsweredByMeta["attempts"] = [];
  const deadKeyIds = new Set<string>();
  const deadModels = new Set<string>();
  const nonUnavailableFailuresByKey = new Map<string, number>();
  let attemptIndex = 0;

  for (const candidate of queue) {
    const { provider, model, keyEntry } = candidate;
    const keyId = keyEntry.record.id;
    if (deadKeyIds.has(keyId)) continue;
    if (deadModels.has(`${provider}:${model}`)) continue;

    attemptIndex += 1;
    params.onAttempt?.({
      provider,
      model,
      keyLabel: keyEntry.record.label,
      attemptNumber: attemptIndex,
    });

    const spec =
      getCachedModelSpec(provider, model) ?? getModelSpec(provider, model);
    const supportsVision =
      spec.supportsVision || isVisionCapableModel(provider, model);
    const sanitizedHistory = supportsVision
      ? nonEmptyHistory
      : nonEmptyHistory.map((m) => ({ role: m.role, content: m.content }));

    const budgetedMessages = buildBudgetedMessages({
      systemBase: params.systemPrompt || DEFAULT_SYSTEM_PROMPT,
      pinnedFacts: params.pinnedFacts,
      rollingSummary: params.rollingSummary,
      history: sanitizedHistory,
      contextWindow: spec.contextWindow,
      maxOutputTokens: spec.maxOutputTokens,
    });

    const startTime = performance.now();
    let streamedText = "";
    let streamedThinking = "";

    const handleFailure = async (
      status: number,
      rawError: string,
      retryAfter: number | null = null
    ) => {
      const classified = classifyProviderError(
        provider,
        status,
        rawError,
        retryAfter
      );

      if (classified.category === "model_unavailable") {
        deadModels.add(`${provider}:${model}`);
        recordUnavailableModel(keyId, provider, model);
        attempts.push({
          provider,
          model,
          keyLabel: keyEntry.record.label,
          reason: classified.userMessage,
        });
        return;
      }

      // On multi-backend aggregators like OpenRouter, a 429 on one :free upstream model
      // shouldn't burn the entire API key on the first attempt — cool only that model and try sibling free models.
      const isPerModelAggregatorRateLimit =
        provider === "openrouter" && classified.category === "rate_limit";

      if (isPerModelAggregatorRateLimit) {
        const prevCount = nonUnavailableFailuresByKey.get(keyId) ?? 0;
        const nextCount = prevCount + 1;
        nonUnavailableFailuresByKey.set(keyId, nextCount);
        deadModels.add(`${provider}:${model}`);
        recordModelCooldown(keyId, provider, model, classified.cooldownMs);

        if (nextCount >= 4) {
          await updateKeyRecord(keyId, {
            lastError: classified.userMessage,
            cooldownUntil: Date.now() + classified.cooldownMs,
          });
          deadKeyIds.add(keyId);
        }
      } else {
        await updateKeyRecord(keyId, {
          lastError: classified.userMessage,
          ...(classified.disableKey ? { enabled: false } : {}),
          ...(classified.cooldownMs > 0
            ? { cooldownUntil: Date.now() + classified.cooldownMs }
            : {}),
        });

        if (classified.disableKey || classified.cooldownMs > 0) {
          deadKeyIds.add(keyId);
        } else if (!classified.retryable) {
          deadKeyIds.add(keyId);
        }
      }

      attempts.push({
        provider,
        model,
        keyLabel: keyEntry.record.label,
        reason: classified.userMessage,
      });
    };

    try {
      const res = await fetch("/api/chat/stream", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-byok-key": keyEntry.apiKey,
        },
        body: JSON.stringify({
          provider,
          model,
          messages: budgetedMessages,
          temperature: params.temperature ?? 0.5,
          maxTokens: spec.maxOutputTokens,
        }),
        signal: params.signal,
      });

      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        const retryAfter = parseRetryAfterMs(res.headers.get("retry-after"));
        await handleFailure(res.status, errPayload.error ?? res.statusText, retryAfter);
        continue;
      }

      if (!res.body) {
        attempts.push({
          provider,
          model,
          keyLabel: keyEntry.record.label,
          reason: "Empty response stream from proxy.",
        });
        continue;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let midStreamError: { status: number; message: string } | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const lines = frame.split("\n");
          let eventType = "message";
          const dataLines: string[] = [];

          for (const line of lines) {
            if (line.startsWith("event:")) {
              eventType = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trimStart());
            }
          }

          if (dataLines.length === 0) continue;
          const rawData = dataLines.join("\n");

          if (eventType === "delta") {
            const parsed = JSON.parse(rawData) as { text: string };
            if (parsed.text) {
              streamedText += parsed.text;
              params.onDelta(parsed.text);
            }
          } else if (eventType === "thinking") {
            const parsed = JSON.parse(rawData) as { text: string };
            if (parsed.text) {
              streamedThinking += parsed.text;
              params.onThinking?.(parsed.text);
            }
          } else if (eventType === "error") {
            const parsed = JSON.parse(rawData) as { status?: number; message?: string };
            midStreamError = {
              status: parsed.status ?? 502,
              message: parsed.message ?? "Upstream stream interrupted",
            };
          }
        }
      }

      if (midStreamError) {
        if (!streamedText) {
          await handleFailure(midStreamError.status, midStreamError.message);
          continue;
        }
        const classified = classifyProviderError(
          provider,
          midStreamError.status,
          midStreamError.message
        );
        throw new Error(classified.userMessage);
      }

      if (!streamedText.trim()) {
        attempts.push({
          provider,
          model,
          keyLabel: keyEntry.record.label,
          reason: `${provider} (${model}) returned an empty completion.`,
        });
        continue;
      }

      await updateKeyRecord(keyId, {
        cooldownUntil: null,
        lastError: undefined,
        lastUsedAt: Date.now(),
      });

      return {
        text: streamedText,
        ...(streamedThinking ? { thinking: streamedThinking } : {}),
        answeredBy: {
          provider,
          model,
          keyId: keyEntry.record.id,
          keyLabel: keyEntry.record.label,
          latencyMs: Math.round(performance.now() - startTime),
          failovers: attempts.length,
          attempts,
        },
      };
    } catch (err) {
      if (params.signal?.aborted) {
        throw err;
      }
      const message = err instanceof Error ? err.message : "Network error";
      if (streamedText) {
        throw new Error(message);
      }
      attempts.push({
        provider,
        model,
        keyLabel: keyEntry.record.label,
        reason: message,
      });
    }
  }

  const summary = attempts
    .map((a) => `• ${a.keyLabel} (${a.model}): ${a.reason}`)
    .join("\n");
  throw new Error(`All available routes failed:\n${summary}`);
}
