import {
  checkSlidingWindowRateLimit,
  createRateLimitResponse,
  getClientIp,
} from "@/lib/router/server-rate-limit";
import { relayUpstreamSse } from "@/lib/router/sse-proxy";
import { ProxyStreamRequestSchema } from "@/lib/validation/schemas";

export const runtime = "edge";

export async function POST(req: Request): Promise<Response> {
  const ip = getClientIp(req);
  const rl = checkSlidingWindowRateLimit({
    key: `chat:stream:${ip}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (!rl.allowed) {
    return createRateLimitResponse(rl);
  }

  const apiKey = req.headers.get("x-byok-key")?.trim();
  if (!apiKey) {
    return Response.json(
      { error: "Missing x-byok-key header." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  let bodyJson: unknown;
  try {
    bodyJson = await req.json();
  } catch {
    return Response.json(
      { error: "Invalid JSON payload." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const parsed = ProxyStreamRequestSchema.safeParse(bodyJson);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request parameters." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  return relayUpstreamSse(req, apiKey, parsed.data);
}
