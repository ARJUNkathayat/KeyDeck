import { z } from "zod";
import {
  checkSlidingWindowRateLimit,
  createRateLimitResponse,
  getClientIp,
} from "@/lib/router/server-rate-limit";
import { relayUpstreamSse } from "@/lib/router/sse-proxy";
import type { ProviderId } from "@/types/domain";

export const runtime = "edge";

const DEMO_LIMIT_PER_DAY = 5;
const DEMO_WINDOW_MS = 24 * 60 * 60_000;

const DemoRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string().min(1).max(20_000),
      })
    )
    .min(1)
    .max(10)
    .superRefine((msgs, ctx) => {
      for (let i = 0; i < msgs.length; i += 1) {
        const m = msgs[i];
        if (m && m.role !== "system" && m.content.length > 4_000) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Message too long for guest trial (max 4,000 chars).",
            path: [i, "content"],
          });
        }
      }
    }),
});

interface DemoRouteConfig {
  provider: ProviderId;
  model: string;
  apiKey: string;
}

function getDemoConfigs(): DemoRouteConfig[] {
  const routes: DemoRouteConfig[] = [];
  const geminiKey = process.env.DEMO_GEMINI_API_KEY?.trim();
  if (geminiKey) {
    routes.push({
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      apiKey: geminiKey,
    });
  }
  const groqKey = process.env.DEMO_GROQ_API_KEY?.trim();
  if (groqKey) {
    routes.push({ provider: "groq", model: "llama-3.1-8b-instant", apiKey: groqKey });
  }
  const openRouterKey = process.env.DEMO_OPENROUTER_API_KEY?.trim();
  if (openRouterKey) {
    routes.push({
      provider: "openrouter",
      model: "openrouter/free",
      apiKey: openRouterKey,
    });
  }
  return routes;
}

export async function GET(req: Request): Promise<Response> {
  const routes = getDemoConfigs();
  const cfg = routes[0];
  if (!cfg) {
    return Response.json(
      { enabled: false, limit: DEMO_LIMIT_PER_DAY, remaining: 0 },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  const ip = getClientIp(req);
  void ip;
  return Response.json(
    {
      enabled: true,
      provider: cfg.provider,
      model: cfg.model,
      limit: DEMO_LIMIT_PER_DAY,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: Request): Promise<Response> {
  const routes = getDemoConfigs();
  if (routes.length === 0) {
    return Response.json(
      {
        error:
          "Guest demo is not configured on this server. Add your own free API key in Key Manager (takes 20 seconds).",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const ip = getClientIp(req);
  const rl = checkSlidingWindowRateLimit({
    key: `demo:ip:${ip}`,
    limit: DEMO_LIMIT_PER_DAY,
    windowMs: DEMO_WINDOW_MS,
  });

  if (!rl.allowed) {
    return createRateLimitResponse(rl);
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

  const parsed = DemoRequestSchema.safeParse(bodyJson);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid trial request." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  let lastResponse: Response | null = null;
  for (const cfg of routes) {
    const res = await relayUpstreamSse(
      req,
      cfg.apiKey,
      {
        provider: cfg.provider,
        model: cfg.model,
        messages: parsed.data.messages,
        temperature: 0.4,
        maxTokens: 1024,
      },
      {
        "X-Demo-Remaining": String(rl.remaining),
        "X-Demo-Provider": cfg.provider,
        "X-Demo-Model": cfg.model,
      }
    );
    if (res.ok) {
      return res;
    }
    lastResponse = res;
  }

  return (
    lastResponse ??
    Response.json(
      { error: "All configured guest demo routes failed." },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    )
  );
}
