import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import type {
  AnalyticsDataFile,
  AnalyticsEvent,
  AnalyticsSummary,
  BreakdownItem,
  DailySeriesPoint,
  VisitorRecord,
} from "./types";

const MAX_EVENTS = 1500;
const MAX_VISITORS = 5000;
const REPEAT_GAP_MS = 30 * 60 * 1000; // 30 minutes = new visit session
const UPSTASH_KEY = "keydeck:analytics:v1";

function createEmptyData(): AnalyticsDataFile {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    visitors: {},
    events: [],
  };
}

function hasUpstash(): boolean {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL?.trim() &&
      process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
  );
}

async function upstashFetch(command: unknown[]): Promise<unknown> {
  const url = process.env.UPSTASH_REDIS_REST_URL!.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN!.trim();
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Upstash REST error (${res.status})`);
  }
  const data = (await res.json()) as { result?: unknown };
  return data.result;
}

let activeStorageMode: AnalyticsSummary["storageMode"] = hasUpstash()
  ? "upstash"
  : "local-file";

function getLocalFilePath(): string {
  return path.join(process.cwd(), ".data", "analytics.json");
}

function getTmpFilePath(): string {
  return path.join(os.tmpdir(), "keydeck-analytics.json");
}

async function loadFromFile(filePath: string): Promise<AnalyticsDataFile | null> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as AnalyticsDataFile;
    if (parsed && parsed.version === 1 && parsed.visitors && Array.isArray(parsed.events)) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

async function saveToFile(filePath: string, data: AnalyticsDataFile): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tempPath = `${filePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(data), "utf8");
  await fs.rename(tempPath, filePath);
}

export async function loadAnalyticsData(): Promise<AnalyticsDataFile> {
  if (hasUpstash()) {
    try {
      activeStorageMode = "upstash";
      const result = await upstashFetch(["GET", UPSTASH_KEY]);
      if (typeof result === "string" && result.trim()) {
        const parsed = JSON.parse(result) as AnalyticsDataFile;
        if (parsed && parsed.version === 1 && parsed.visitors && Array.isArray(parsed.events)) {
          return parsed;
        }
      }
      return createEmptyData();
    } catch {
      // Fallback safely to file storage if Upstash is unreachable
    }
  }

  const localPath = getLocalFilePath();
  const localData = await loadFromFile(localPath);
  if (localData) {
    activeStorageMode = "local-file";
    return localData;
  }

  const tmpPath = getTmpFilePath();
  const tmpData = await loadFromFile(tmpPath);
  if (tmpData) {
    activeStorageMode = "tmp-file";
    return tmpData;
  }

  return createEmptyData();
}

export async function saveAnalyticsData(data: AnalyticsDataFile): Promise<void> {
  data.updatedAt = new Date().toISOString();

  // Keep storage bounded
  if (data.events.length > MAX_EVENTS) {
    data.events = data.events.slice(-MAX_EVENTS);
  }
  const visitorKeys = Object.keys(data.visitors);
  if (visitorKeys.length > MAX_VISITORS) {
    const sorted = visitorKeys.sort((a, b) =>
      (data.visitors[a]?.lastSeenAt || "").localeCompare(data.visitors[b]?.lastSeenAt || "")
    );
    const removeCount = visitorKeys.length - MAX_VISITORS;
    for (let i = 0; i < removeCount; i++) {
      const k = sorted[i];
      if (k) delete data.visitors[k];
    }
  }

  if (hasUpstash()) {
    try {
      await upstashFetch(["SET", UPSTASH_KEY, JSON.stringify(data)]);
      activeStorageMode = "upstash";
      return;
    } catch {
      // Fallback below
    }
  }

  try {
    await saveToFile(getLocalFilePath(), data);
    activeStorageMode = "local-file";
    return;
  } catch {
    await saveToFile(getTmpFilePath(), data);
    activeStorageMode = "tmp-file";
  }
}

export async function clearAnalyticsData(): Promise<void> {
  const empty = createEmptyData();
  await saveAnalyticsData(empty);
}

export async function recordPageView(params: {
  visitorId: string;
  path: string;
  referrer: string;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  browser: string;
  os: string;
  device: VisitorRecord["device"];
  ipHash: string;
}): Promise<{ isRepeat: boolean; visitCount: number }> {
  const data = await loadAnalyticsData();
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  const existing = data.visitors[params.visitorId];
  let visitCount = 1;
  let isRepeat = false;

  if (existing) {
    const lastMs = Date.parse(existing.lastSeenAt) || 0;
    const isNewSession = nowMs - lastMs >= REPEAT_GAP_MS;
    visitCount = existing.visitCount + (isNewSession ? 1 : 0);
    isRepeat = visitCount > 1;

    data.visitors[params.visitorId] = {
      ...existing,
      lastSeenAt: nowIso,
      visitCount,
      pageViews: existing.pageViews + 1,
      country: params.country !== "Unknown" ? params.country : existing.country,
      countryCode:
        params.countryCode !== "UN" ? params.countryCode : existing.countryCode,
      region: params.region !== "Unknown" ? params.region : existing.region,
      city: params.city !== "Unknown" ? params.city : existing.city,
      browser: params.browser,
      os: params.os,
      device: params.device,
      lastPath: params.path,
      referrer: params.referrer !== "Direct" ? params.referrer : existing.referrer,
      ipHash: params.ipHash,
    };
  } else {
    data.visitors[params.visitorId] = {
      visitorId: params.visitorId,
      firstSeenAt: nowIso,
      lastSeenAt: nowIso,
      visitCount: 1,
      pageViews: 1,
      country: params.country,
      countryCode: params.countryCode,
      region: params.region,
      city: params.city,
      browser: params.browser,
      os: params.os,
      device: params.device,
      lastPath: params.path,
      referrer: params.referrer,
      ipHash: params.ipHash,
    };
  }

  const event: AnalyticsEvent = {
    id: crypto.randomBytes(6).toString("hex"),
    visitorId: params.visitorId,
    path: params.path,
    referrer: params.referrer,
    country: params.country,
    countryCode: params.countryCode,
    region: params.region,
    city: params.city,
    browser: params.browser,
    os: params.os,
    device: params.device,
    isRepeat,
    visitCount,
    timestamp: nowIso,
  };

  data.events.push(event);
  await saveAnalyticsData(data);

  return { isRepeat, visitCount };
}

function buildBreakdown(
  events: AnalyticsEvent[],
  visitorsMap: Record<string, VisitorRecord>,
  keyFn: (e: AnalyticsEvent) => { label: string; code?: string },
  limit = 10
): BreakdownItem[] {
  const buckets = new Map<
    string,
    { label: string; code?: string; count: number; unique: Set<string>; repeat: Set<string> }
  >();

  for (const e of events) {
    const { label, code } = keyFn(e);
    const key = label || "Unknown";
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { label: key, code, count: 0, unique: new Set(), repeat: new Set() };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    bucket.unique.add(e.visitorId);
    const v = visitorsMap[e.visitorId];
    if (e.isRepeat || (v && v.visitCount > 1)) {
      bucket.repeat.add(e.visitorId);
    }
  }

  const total = Math.max(1, events.length);
  return Array.from(buckets.values())
    .sort((a, b) => b.unique.size - a.unique.size || b.count - a.count)
    .slice(0, limit)
    .map((b) => ({
      label: b.label,
      code: b.code,
      count: b.count,
      uniqueVisitors: b.unique.size,
      repeatVisitors: b.repeat.size,
      sharePct: Math.round((b.count / total) * 1000) / 10,
    }));
}

export async function getAnalyticsSummary(days = 30): Promise<AnalyticsSummary> {
  const clampedDays = days <= 0 ? 0 : Math.min(365, Math.max(1, days));
  const data = await loadAnalyticsData();
  const nowMs = Date.now();
  const cutoffMs = clampedDays > 0 ? nowMs - clampedDays * 24 * 60 * 60 * 1000 : 0;

  const filteredEvents = data.events.filter(
    (e) => !cutoffMs || Date.parse(e.timestamp) >= cutoffMs
  );

  const activeVisitorIds = new Set(filteredEvents.map((e) => e.visitorId));
  const visitorsList = Object.values(data.visitors).filter(
    (v) => !cutoffMs || activeVisitorIds.has(v.visitorId)
  );

  const totalVisitors = visitorsList.length;
  const repeatVisitors = visitorsList.filter((v) => v.visitCount > 1).length;
  const newVisitors = Math.max(0, totalVisitors - repeatVisitors);
  const repeatRatePct =
    totalVisitors > 0 ? Math.round((repeatVisitors / totalVisitors) * 1000) / 10 : 0;

  const activeLast24h = Object.values(data.visitors).filter(
    (v) => nowMs - Date.parse(v.lastSeenAt) <= 24 * 60 * 60 * 1000
  ).length;
  const activeLast7d = Object.values(data.visitors).filter(
    (v) => nowMs - Date.parse(v.lastSeenAt) <= 7 * 24 * 60 * 60 * 1000
  ).length;

  // Daily series (last min(clampedDays || 14, 30) days)
  const seriesDays = clampedDays > 0 ? Math.min(clampedDays, 30) : 14;
  const dailySeries: DailySeriesPoint[] = [];
  for (let i = seriesDays - 1; i >= 0; i--) {
    const d = new Date(nowMs - i * 24 * 60 * 60 * 1000);
    const isoDate = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const dayEvents = data.events.filter((e) => e.timestamp.slice(0, 10) === isoDate);
    const unique = new Set(dayEvents.map((e) => e.visitorId));
    const repeat = new Set(
      dayEvents
        .filter((e) => e.isRepeat || (data.visitors[e.visitorId]?.visitCount || 0) > 1)
        .map((e) => e.visitorId)
    );
    dailySeries.push({
      date: isoDate,
      label,
      pageViews: dayEvents.length,
      uniqueVisitors: unique.size,
      repeatVisitors: repeat.size,
    });
  }

  const recentVisitors = [...visitorsList]
    .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))
    .slice(0, 100);

  const recentEvents = [...filteredEvents].reverse().slice(0, 100);

  return {
    storageMode: activeStorageMode,
    timeframeDays: clampedDays,
    generatedAt: new Date().toISOString(),
    totals: {
      totalVisitors,
      newVisitors,
      repeatVisitors,
      repeatRatePct,
      totalPageViews: filteredEvents.length,
      activeLast24h,
      activeLast7d,
    },
    dailySeries,
    countries: buildBreakdown(filteredEvents, data.visitors, (e) => ({
      label: e.country,
      code: e.countryCode,
    })),
    locations: buildBreakdown(filteredEvents, data.visitors, (e) => ({
      label:
        e.city && e.city !== "Unknown"
          ? `${e.city}, ${e.countryCode !== "UN" ? e.countryCode : e.country}`
          : `${e.region && e.region !== "Unknown" ? `${e.region}, ` : ""}${e.country}`,
      code: e.countryCode,
    })),
    pages: buildBreakdown(filteredEvents, data.visitors, (e) => ({ label: e.path })),
    referrers: buildBreakdown(filteredEvents, data.visitors, (e) => ({ label: e.referrer })),
    devices: buildBreakdown(filteredEvents, data.visitors, (e) => ({ label: e.device })),
    browsers: buildBreakdown(filteredEvents, data.visitors, (e) => ({ label: e.browser })),
    operatingSystems: buildBreakdown(filteredEvents, data.visitors, (e) => ({
      label: e.os,
    })),
    recentVisitors,
    recentEvents,
  };
}
