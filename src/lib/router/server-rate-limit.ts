export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

interface WindowBucket {
  timestamps: number[];
}

const store = new Map<string, WindowBucket>();
let lastPruneMs = 0;

function pruneExpired(nowMs: number, windowMs: number): void {
  if (nowMs - lastPruneMs < windowMs && store.size < 2_000) return;
  lastPruneMs = nowMs;
  const cutoff = nowMs - windowMs;
  for (const [key, bucket] of store.entries()) {
    const kept = bucket.timestamps.filter((t) => t > cutoff);
    if (kept.length === 0) {
      store.delete(key);
    } else {
      bucket.timestamps = kept;
    }
  }
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  return "local";
}

export function checkSlidingWindowRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
  nowMs?: number;
}): RateLimitResult {
  const now = params.nowMs ?? Date.now();
  const cutoff = now - params.windowMs;
  pruneExpired(now, params.windowMs);

  const bucket = store.get(params.key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

  if (bucket.timestamps.length >= params.limit) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterMs = Math.max(1_000, oldest + params.windowMs - now);
    store.set(params.key, bucket);
    return {
      allowed: false,
      limit: params.limit,
      remaining: 0,
      retryAfterSec: Math.ceil(retryAfterMs / 1000),
    };
  }

  bucket.timestamps.push(now);
  store.set(params.key, bucket);

  return {
    allowed: true,
    limit: params.limit,
    remaining: Math.max(0, params.limit - bucket.timestamps.length),
    retryAfterSec: 0,
  };
}

export function resetRateLimiterForTests(): void {
  store.clear();
  lastPruneMs = 0;
}

export function createRateLimitResponse(result: RateLimitResult): Response {
  return Response.json(
    {
      error: `Rate limit exceeded. Retry after ${result.retryAfterSec}s.`,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(result.retryAfterSec),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": "0",
        "Cache-Control": "no-store",
      },
    }
  );
}
