import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildAdminCookieHeader,
  createSessionToken,
  verifyAdminLogin,
} from "@/lib/analytics/auth";
import {
  checkSlidingWindowRateLimit,
  createRateLimitResponse,
  getClientIp,
} from "@/lib/router/server-rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LoginSchema = z.object({
  username: z.string().trim().min(1).max(80),
  password: z.string().min(1).max(200),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rl = checkSlidingWindowRateLimit({
    key: `admin-login:${ip}`,
    limit: 12,
    windowMs: 15 * 60_000,
  });
  if (!rl.allowed) return createRateLimitResponse(rl);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Username and password are required." },
      { status: 400 }
    );
  }

  const check = verifyAdminLogin(parsed.data.username, parsed.data.password);
  if (!check.ok) {
    return NextResponse.json(
      { error: check.reason || "Unauthorized" },
      { status: check.reason?.includes("not configured") ? 503 : 401 }
    );
  }

  const token = createSessionToken(parsed.data.username.trim());
  const res = NextResponse.json(
    { ok: true, username: parsed.data.username.trim() },
    { headers: { "Cache-Control": "no-store" } }
  );
  res.cookies.set(buildAdminCookieHeader(token));
  return res;
}
