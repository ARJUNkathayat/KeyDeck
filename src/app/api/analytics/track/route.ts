import { z } from "zod";
import {
  checkSlidingWindowRateLimit,
  createRateLimitResponse,
  getClientIp,
} from "@/lib/router/server-rate-limit";
import {
  hashIp,
  normalizeReferrer,
  parseUserAgent,
  resolveGeo,
} from "@/lib/analytics/geo";
import { recordPageView } from "@/lib/analytics/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TrackSchema = z.object({
  visitorId: z
    .string()
    .trim()
    .min(6)
    .max(80)
    .regex(/^[a-zA-Z0-9_-]+$/),
  path: z.string().trim().min(1).max(200),
  referrer: z.string().trim().max(500).optional(),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rl = checkSlidingWindowRateLimit({
    key: `analytics-track:${ip}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (!rl.allowed) return createRateLimitResponse(rl);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = TrackSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid tracking payload" }, { status: 400 });
  }

  const cleanPath = parsed.data.path.startsWith("/")
    ? parsed.data.path.split("?")[0] || "/"
    : "/";

  // Skip admin & API routes
  if (cleanPath.startsWith("/admin") || cleanPath.startsWith("/api")) {
    return Response.json({ skipped: true });
  }

  const ua = parseUserAgent(req.headers.get("user-agent"));
  const geo = await resolveGeo(req, ip);
  const referrer = normalizeReferrer(parsed.data.referrer);
  const ipHash = hashIp(ip);

  const result = await recordPageView({
    visitorId: parsed.data.visitorId,
    path: cleanPath,
    referrer,
    country: geo.country,
    countryCode: geo.countryCode,
    region: geo.region,
    city: geo.city,
    browser: ua.browser,
    os: ua.os,
    device: ua.device,
    ipHash,
  });

  return Response.json(
    { ok: true, isRepeat: result.isRepeat, visitCount: result.visitCount },
    { headers: { "Cache-Control": "no-store" } }
  );
}
