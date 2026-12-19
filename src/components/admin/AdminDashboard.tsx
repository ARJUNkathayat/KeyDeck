"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowLeft,
  Globe,
  Laptop,
  Lock,
  LogOut,
  MapPin,
  RefreshCw,
  Repeat,
  Search,
  Trash2,
  UserPlus,
  Users,
  Zap,
} from "lucide-react";
import type { AnalyticsSummary, BreakdownItem } from "@/lib/analytics/types";

interface AdminDashboardProps {
  initialAuthed: boolean;
  usingDevFallback: boolean;
  defaultUsername: string;
}

function formatRelative(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function flagEmoji(code: string | undefined): string {
  if (!code || code.length !== 2 || !/^[A-Z]{2}$/.test(code)) return "🌐";
  const offset = 127397;
  return String.fromCodePoint(code.charCodeAt(0) + offset, code.charCodeAt(1) + offset);
}

function BreakdownCard({
  title,
  icon,
  items,
  showFlag = false,
  emptyLabel = "No data yet",
}: {
  title: string;
  icon: React.ReactNode;
  items: BreakdownItem[];
  showFlag?: boolean;
  emptyLabel?: string;
}) {
  const maxVal = Math.max(1, ...items.map((i) => i.count));
  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0d0e11] p-5">
      <div className="mb-4 flex items-center gap-2 text-sm font-medium text-[#f7f8f8]">
        {icon}
        {title}
      </div>
      {items.length === 0 ? (
        <div className="py-8 text-center text-xs text-[#5e646e]">{emptyLabel}</div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <div key={item.label} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex min-w-0 items-center gap-2 truncate text-[#d6d9df]">
                  {showFlag && <span className="shrink-0">{flagEmoji(item.code)}</span>}
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-[#8a8f98]">
                  {item.repeatVisitors > 0 && (
                    <span className="rounded bg-[#c97856]/15 px-1.5 py-0.5 text-[10px] text-[#e09c7d]">
                      {item.repeatVisitors} repeat
                    </span>
                  )}
                  <span className="text-[#f7f8f8]">{item.uniqueVisitors}</span>
                  <span className="text-[#5e646e]">({item.sharePct}%)</span>
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                <div
                  className="h-full rounded-full bg-[#c97856]/80 transition-all duration-500"
                  style={{ width: `${Math.max(4, Math.round((item.count / maxVal) * 100))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AdminDashboard({
  initialAuthed,
  usingDevFallback,
  defaultUsername,
}: AdminDashboardProps) {
  const [authed, setAuthed] = useState(initialAuthed);
  const [username, setUsername] = useState(defaultUsername || "admin");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [days, setDays] = useState<"7" | "14" | "30" | "all">("30");
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [visitorFilter, setVisitorFilter] = useState<"all" | "repeat" | "new">("all");
  const [search, setSearch] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const fetchAnalytics = useCallback(async (range: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/analytics?days=${encodeURIComponent(range)}`, {
        cache: "no-store",
      });
      if (res.status === 401) {
        setAuthed(false);
        setSummary(null);
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Request failed (${res.status})`);
      }
      const data = (await res.json()) as AnalyticsSummary;
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authed) {
      void fetchAnalytics(days);
    }
  }, [authed, days, fetchAnalytics]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setAuthError(data.error || "Sign in failed.");
        return;
      }
      setPassword("");
      setAuthed(true);
    } catch {
      setAuthError("Network error while signing in.");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/admin/logout", { method: "POST" });
    setAuthed(false);
    setSummary(null);
  };

  const handleClearData = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    setLoading(true);
    try {
      const res = await fetch("/api/admin/analytics", { method: "DELETE" });
      if (res.ok) {
        await fetchAnalytics(days);
      }
    } finally {
      setLoading(false);
    }
  };

  const filteredVisitors = useMemo(() => {
    if (!summary) return [];
    const q = search.trim().toLowerCase();
    return summary.recentVisitors.filter((v) => {
      if (visitorFilter === "repeat" && v.visitCount <= 1) return false;
      if (visitorFilter === "new" && v.visitCount > 1) return false;
      if (!q) return true;
      return (
        v.country.toLowerCase().includes(q) ||
        v.city.toLowerCase().includes(q) ||
        v.region.toLowerCase().includes(q) ||
        v.lastPath.toLowerCase().includes(q) ||
        v.browser.toLowerCase().includes(q) ||
        v.os.toLowerCase().includes(q) ||
        v.visitorId.toLowerCase().includes(q)
      );
    });
  }, [summary, visitorFilter, search]);

  if (!authed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#08090a] px-5 text-[#f7f8f8]">
        <div className="kd-fade-up w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#0d0e11] p-7">
          <div className="mb-6 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.12] bg-[#141519] text-[#c97856]">
                <Lock className="h-4 w-4" />
              </span>
              <div>
                <h1 className="text-base font-semibold tracking-tight">Keydeck Admin</h1>
                <p className="text-xs text-[#696f7a]">Visitor &amp; Geo Analytics</p>
              </div>
            </div>
            <Link
              href="/"
              className="text-xs text-[#8a8f98] transition hover:text-[#f7f8f8]"
            >
              ← Site
            </Link>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#a3a8b3]" htmlFor="admin-user">
                Username
              </label>
              <input
                id="admin-user"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#08090a] px-3 py-2 text-sm text-[#f7f8f8] outline-none transition focus:border-[#c97856]/70"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#a3a8b3]" htmlFor="admin-pass">
                Password
              </label>
              <input
                id="admin-pass"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter admin password"
                className="w-full rounded-lg border border-white/[0.1] bg-[#08090a] px-3 py-2 text-sm text-[#f7f8f8] outline-none transition focus:border-[#c97856]/70"
                required
              />
            </div>

            {authError && (
              <div className="rounded-lg border border-[#d47a7a]/35 bg-[#d47a7a]/10 px-3 py-2 text-xs text-[#e6a4a4]">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={loggingIn}
              className="flex w-full cursor-pointer items-center justify-center rounded-lg bg-[#f7f8f8] px-4 py-2.5 text-sm font-medium text-[#08090a] transition hover:bg-white disabled:opacity-60"
            >
              {loggingIn ? "Signing in..." : "Sign in to Analytics"}
            </button>
          </form>

          {usingDevFallback && (
            <div className="mt-5 rounded-lg border border-[#d4a756]/25 bg-[#d4a756]/8 px-3 py-2 text-[11px] leading-relaxed text-[#d4a756]">
              Dev mode default: <code className="font-mono">admin</code> /{" "}
              <code className="font-mono">admin123</code>. Set{" "}
              <code className="font-mono">ADMIN_PASSWORD</code> in{" "}
              <code className="font-mono">.env.local</code> before deploying.
            </div>
          )}
        </div>
      </div>
    );
  }

  const maxDaily = Math.max(1, ...(summary?.dailySeries.map((d) => d.pageViews) || [1]));

  return (
    <div className="min-h-screen bg-[#08090a] text-[#f7f8f8]">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#08090a]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3.5 sm:px-8">
          <div className="flex items-center gap-3">
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.12] bg-[#121316] text-[#c97856]">
              <Zap className="h-3.5 w-3.5" />
            </span>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold">
                Keydeck Admin
                {summary && (
                  <span className="rounded border border-white/[0.08] bg-[#121316] px-1.5 py-0.5 font-mono text-[10px] font-normal text-[#8a8f98]">
                    {summary.storageMode}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[#696f7a]">
                Visitors, repeat sessions, geography &amp; device analytics
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-white/[0.09] bg-[#0d0e11] p-0.5 text-xs">
              {(
                [
                  { id: "7", label: "7d" },
                  { id: "14", label: "14d" },
                  { id: "30", label: "30d" },
                  { id: "all", label: "All" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDays(opt.id)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 transition ${
                    days === opt.id
                      ? "bg-[#1a1c21] font-medium text-[#f7f8f8]"
                      : "text-[#8a8f98] hover:text-[#f7f8f8]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void fetchAnalytics(days)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#0d0e11] px-3 py-1.5 text-xs text-[#d2d5dc] transition hover:border-white/[0.18]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>

            <button
              type="button"
              onClick={() => void handleClearData()}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition ${
                confirmClear
                  ? "border-[#d47a7a]/50 bg-[#d47a7a]/15 text-[#f2b3b3]"
                  : "border-white/[0.09] bg-[#0d0e11] text-[#8a8f98] hover:text-[#f7f8f8]"
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {confirmClear ? "Confirm Clear" : "Clear"}
            </button>

            <Link
              href="/"
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.09] bg-[#0d0e11] px-3 py-1.5 text-xs text-[#8a8f98] transition hover:text-[#f7f8f8]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Site
            </Link>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#0d0e11] px-3 py-1.5 text-xs text-[#8a8f98] transition hover:text-[#f7f8f8]"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-5 py-8 sm:px-8">
        {error && (
          <div className="rounded-xl border border-[#d47a7a]/35 bg-[#d47a7a]/10 px-4 py-3 text-sm text-[#e6a4a4]">
            {error}
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {[
            {
              label: "Total Visitors",
              value: summary?.totals.totalVisitors ?? 0,
              sub: `${summary?.totals.activeLast7d ?? 0} active (7d)`,
              icon: <Users className="h-4 w-4 text-[#f7f8f8]" />,
            },
            {
              label: "Repeat Visitors",
              value: summary?.totals.repeatVisitors ?? 0,
              sub: `${summary?.totals.repeatRatePct ?? 0}% repeat rate`,
              icon: <Repeat className="h-4 w-4 text-[#c97856]" />,
            },
            {
              label: "New Visitors",
              value: summary?.totals.newVisitors ?? 0,
              sub: "First-time sessions",
              icon: <UserPlus className="h-4 w-4 text-[#7fa68c]" />,
            },
            {
              label: "Page Views",
              value: summary?.totals.totalPageViews ?? 0,
              sub: days === "all" ? "All time" : `Last ${days} days`,
              icon: <Activity className="h-4 w-4 text-[#d4a756]" />,
            },
            {
              label: "Active (24h)",
              value: summary?.totals.activeLast24h ?? 0,
              sub: "Unique last 24 hours",
              icon: <Globe className="h-4 w-4 text-[#95b6a0]" />,
            },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="kd-fade-up rounded-xl border border-white/[0.08] bg-[#0d0e11] p-4"
            >
              <div className="flex items-center justify-between text-xs text-[#8a8f98]">
                <span>{kpi.label}</span>
                {kpi.icon}
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#f7f8f8]">
                {kpi.value.toLocaleString()}
              </div>
              <div className="mt-1 text-[11px] text-[#696f7a]">{kpi.sub}</div>
            </div>
          ))}
        </div>

        {/* Daily Traffic Chart */}
        <section className="rounded-xl border border-white/[0.08] bg-[#0d0e11] p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-medium text-[#f7f8f8]">Daily Traffic</h2>
              <p className="text-xs text-[#696f7a]">
                Page views (ivory) and repeat visitors (terracotta)
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] text-[#8a8f98]">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[#f7f8f8]/80" /> Views
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[#c97856]" /> Repeat
              </span>
            </div>
          </div>

          <div className="flex h-44 items-end gap-1.5 overflow-x-auto pt-4">
            {(summary?.dailySeries || []).map((pt) => {
              const totalPct = pt.pageViews > 0 ? Math.max(8, (pt.pageViews / maxDaily) * 100) : 2;
              const repeatPct =
                pt.repeatVisitors > 0 ? Math.max(6, (pt.repeatVisitors / maxDaily) * 100) : 0;
              return (
                <div
                  key={pt.date}
                  className="group flex min-w-[20px] flex-1 flex-col items-center gap-1.5"
                  title={`${pt.label}: ${pt.pageViews} views, ${pt.uniqueVisitors} unique, ${pt.repeatVisitors} repeat`}
                >
                  <div className="relative flex h-32 w-full items-end justify-center gap-0.5">
                    <div
                      className="w-full max-w-[14px] rounded-t bg-[#f7f8f8]/75 transition-all duration-300 group-hover:bg-white"
                      style={{ height: `${totalPct}%` }}
                    />
                    {repeatPct > 0 && (
                      <div
                        className="w-full max-w-[10px] rounded-t bg-[#c97856] transition-all duration-300"
                        style={{ height: `${repeatPct}%` }}
                      />
                    )}
                  </div>
                  <span className="font-mono text-[9.5px] text-[#5e646e]">
                    {pt.label.split(" ")[1]}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Countries & Locations */}
        <div className="grid gap-5 lg:grid-cols-2">
          <BreakdownCard
            title="Visitors by Country"
            icon={<Globe className="h-4 w-4 text-[#c97856]" />}
            items={summary?.countries || []}
            showFlag
          />
          <BreakdownCard
            title="Cities & Regions"
            icon={<MapPin className="h-4 w-4 text-[#7fa68c]" />}
            items={summary?.locations || []}
            showFlag
          />
        </div>

        {/* Pages, Referrers, Devices, Browsers, OS */}
        <div className="grid gap-5 md:grid-cols-2">
          <BreakdownCard
            title="Top Pages"
            icon={<Activity className="h-4 w-4 text-[#d4a756]" />}
            items={summary?.pages || []}
          />
          <BreakdownCard
            title="Referrers"
            icon={<RefreshCw className="h-4 w-4 text-[#8a8f98]" />}
            items={summary?.referrers || []}
          />
        </div>

        <div className="grid gap-5 md:grid-cols-3">
          <BreakdownCard
            title="Devices"
            icon={<Laptop className="h-4 w-4 text-[#c97856]" />}
            items={summary?.devices || []}
          />
          <BreakdownCard
            title="Browsers"
            icon={<Globe className="h-4 w-4 text-[#7fa68c]" />}
            items={summary?.browsers || []}
          />
          <BreakdownCard
            title="Operating Systems"
            icon={<Laptop className="h-4 w-4 text-[#d4a756]" />}
            items={summary?.operatingSystems || []}
          />
        </div>

        {/* Recent Visitors Log */}
        <section className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0d0e11]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] p-5">
            <div>
              <h2 className="text-sm font-medium text-[#f7f8f8]">Recent Visitors</h2>
              <p className="text-xs text-[#696f7a]">
                Unique visitors with repeat session count, place, and device
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#5e646e]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search country, city, page..."
                  className="w-52 rounded-lg border border-white/[0.09] bg-[#08090a] py-1.5 pr-3 pl-8 text-xs text-[#f7f8f8] outline-none focus:border-[#c97856]/60"
                />
              </div>
              <div className="flex rounded-lg border border-white/[0.09] bg-[#08090a] p-0.5 text-xs">
                {(["all", "repeat", "new"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setVisitorFilter(f)}
                    className={`cursor-pointer rounded-md px-2.5 py-1 capitalize transition ${
                      visitorFilter === f
                        ? "bg-[#1a1c21] text-[#f7f8f8]"
                        : "text-[#8a8f98] hover:text-[#f7f8f8]"
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.06] bg-[#0a0b0e] text-[11px] uppercase tracking-wider text-[#696f7a]">
                <tr>
                  <th className="px-5 py-3 font-medium">Visitor</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Location</th>
                  <th className="px-4 py-3 font-medium">Visits / Views</th>
                  <th className="px-4 py-3 font-medium">Last Page</th>
                  <th className="px-4 py-3 font-medium">Device</th>
                  <th className="px-5 py-3 text-right font-medium">Last Seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredVisitors.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-[#5e646e]">
                      No matching visitors yet. Open the landing page to record live visits.
                    </td>
                  </tr>
                ) : (
                  filteredVisitors.map((v) => (
                    <tr key={v.visitorId} className="transition hover:bg-white/[0.02]">
                      <td className="px-5 py-3 font-mono text-[11px] text-[#a3a8b3]">
                        {v.visitorId.slice(0, 12)}
                      </td>
                      <td className="px-4 py-3">
                        {v.visitCount > 1 ? (
                          <span className="inline-flex items-center gap-1 rounded border border-[#c97856]/35 bg-[#c97856]/12 px-2 py-0.5 text-[10.5px] font-medium text-[#e09c7d]">
                            <Repeat className="h-3 w-3" /> Repeat
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded border border-[#7fa68c]/35 bg-[#7fa68c]/12 px-2 py-0.5 text-[10.5px] font-medium text-[#95b6a0]">
                            New
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#d6d9df]">
                        <span className="mr-1.5">{flagEmoji(v.countryCode)}</span>
                        {v.city && v.city !== "Unknown" ? `${v.city}, ` : ""}
                        {v.country}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#a3a8b3]">
                        {v.visitCount} / {v.pageViews}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#8a8f98]">
                        {v.lastPath}
                      </td>
                      <td className="px-4 py-3 text-[#8a8f98]">
                        {v.device} · {v.browser} / {v.os}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-[11px] text-[#696f7a]">
                        {formatRelative(v.lastSeenAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
