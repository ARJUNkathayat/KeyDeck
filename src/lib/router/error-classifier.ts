import type { ClassifiedProviderError, ProviderId } from "@/types/domain";

export function sanitizeErrorText(raw: string): string {
  // Strip any bearer tokens or common key prefixes if echoed by an upstream service
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/(AIza[0-9A-Za-z_-]{10,}|AQ\.[0-9A-Za-z_-]{10,}|gsk_[0-9A-Za-z_-]{10,}|sk-or-v1-[0-9A-Za-z_-]{10,}|csk-[0-9A-Za-z_-]{10,})/g, "[REDACTED]")
    .slice(0, 260);
}

export function parseRetryAfterMs(retryAfterHeader: string | null): number | null {
  if (!retryAfterHeader) return null;
  const seconds = Number(retryAfterHeader);
  if (!Number.isNaN(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 10 * 60_000);
  }
  const dateMs = Date.parse(retryAfterHeader);
  if (!Number.isNaN(dateMs)) {
    const diff = dateMs - Date.now();
    if (diff > 0) return Math.min(diff, 10 * 60_000);
  }
  return null;
}

export function classifyProviderError(
  provider: ProviderId,
  status: number,
  rawMessage: string,
  retryAfterMs?: number | null
): ClassifiedProviderError {
  const clean = sanitizeErrorText(rawMessage || "");
  const lower = clean.toLowerCase();

  if (
    status === 404 ||
    lower.includes("model_not_found") ||
    lower.includes("does not exist or you do not have access") ||
    lower.includes("does not exist") ||
    lower.includes("not found") ||
    lower.includes("no endpoints found")
  ) {
    return {
      category: "model_unavailable",
      status,
      userMessage: clean
        ? `${provider}: Model unavailable (${clean}).`
        : `${provider}: Selected model is unavailable on this endpoint.`,
      retryable: true,
      disableKey: false,
      cooldownMs: 0,
    };
  }

  if (status === 401 || lower.includes("invalid api key") || lower.includes("incorrect api key")) {
    return {
      category: "invalid_key",
      status,
      userMessage: `${provider}: Invalid API key. Check or replace this key in Key Manager.`,
      retryable: true,
      disableKey: true,
      cooldownMs: 0,
    };
  }

  if (
    status === 403 ||
    lower.includes("expired") ||
    lower.includes("revoked") ||
    lower.includes("permission denied")
  ) {
    return {
      category: "expired_key",
      status,
      userMessage: `${provider}: Key expired, revoked, or lacks model permission.`,
      retryable: true,
      disableKey: true,
      cooldownMs: 0,
    };
  }

  if (status === 429 || lower.includes("rate limit") || lower.includes("too many requests")) {
    const isDailyQuota =
      lower.includes("daily") ||
      lower.includes("quota exceeded") ||
      lower.includes("insufficient_quota");
    const defaultCooldown = isDailyQuota ? 15 * 60_000 : 45_000;
    const cooldownMs = retryAfterMs && retryAfterMs > 0 ? retryAfterMs : defaultCooldown;
    return {
      category: isDailyQuota ? "quota_exhausted" : "rate_limit",
      status,
      userMessage: `${provider}: ${
        isDailyQuota ? "Free quota exhausted" : "Rate limit hit (429)"
      }. Cooling down for ${Math.ceil(cooldownMs / 1000)}s.`,
      retryable: true,
      disableKey: false,
      cooldownMs,
    };
  }

  if (
    status === 413 ||
    lower.includes("context length") ||
    lower.includes("maximum context") ||
    lower.includes("too many tokens")
  ) {
    return {
      category: "context_too_long",
      status,
      userMessage: `${provider}: Prompt exceeded this model's context window.`,
      retryable: true,
      disableKey: false,
      cooldownMs: 0,
    };
  }

  if (status === 400) {
    return {
      category: "provider_error",
      status,
      userMessage: clean || `${provider}: Request rejected (400).`,
      retryable: false,
      disableKey: false,
      cooldownMs: 0,
    };
  }

  if (status >= 500 || status === 502 || status === 503 || status === 504) {
    return {
      category: "provider_error",
      status,
      userMessage: `${provider}: Upstream server error (${status}). Switching route.`,
      retryable: true,
      disableKey: false,
      cooldownMs: 20_000,
    };
  }

  return {
    category: status === 0 ? "network" : "provider_error",
    status,
    userMessage: clean || `${provider}: Request failed (${status || "network"}).`,
    retryable: status === 0 || status >= 500,
    disableKey: false,
    cooldownMs: 10_000,
  };
}
