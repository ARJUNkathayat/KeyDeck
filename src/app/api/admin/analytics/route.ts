import { isAdminAuthenticated } from "@/lib/analytics/auth";
import { clearAnalyticsData, getAnalyticsSummary } from "@/lib/analytics/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const authed = await isAdminAuthenticated();
  if (!authed) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const rawDays = searchParams.get("days");
  const days = rawDays === "all" ? 0 : Number.parseInt(rawDays || "30", 10);
  const safeDays = Number.isFinite(days) ? days : 30;

  const summary = await getAnalyticsSummary(safeDays);
  return Response.json(summary, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function DELETE() {
  const authed = await isAdminAuthenticated();
  if (!authed) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  await clearAnalyticsData();
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
