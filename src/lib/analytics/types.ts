export interface VisitorRecord {
  visitorId: string;
  firstSeenAt: string;
  lastSeenAt: string;
  visitCount: number;
  pageViews: number;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  browser: string;
  os: string;
  device: "Desktop" | "Mobile" | "Tablet" | "Bot";
  lastPath: string;
  referrer: string;
  ipHash: string;
}

export interface AnalyticsEvent {
  id: string;
  visitorId: string;
  path: string;
  referrer: string;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  browser: string;
  os: string;
  device: "Desktop" | "Mobile" | "Tablet" | "Bot";
  isRepeat: boolean;
  visitCount: number;
  timestamp: string;
}

export interface AnalyticsDataFile {
  version: 1;
  updatedAt: string;
  visitors: Record<string, VisitorRecord>;
  events: AnalyticsEvent[];
}

export interface BreakdownItem {
  label: string;
  code?: string;
  count: number;
  uniqueVisitors: number;
  repeatVisitors: number;
  sharePct: number;
}

export interface DailySeriesPoint {
  date: string;
  label: string;
  pageViews: number;
  uniqueVisitors: number;
  repeatVisitors: number;
}

export interface AnalyticsSummary {
  storageMode: "upstash" | "local-file" | "tmp-file";
  timeframeDays: number;
  generatedAt: string;
  totals: {
    totalVisitors: number;
    newVisitors: number;
    repeatVisitors: number;
    repeatRatePct: number;
    totalPageViews: number;
    activeLast24h: number;
    activeLast7d: number;
  };
  dailySeries: DailySeriesPoint[];
  countries: BreakdownItem[];
  locations: BreakdownItem[];
  pages: BreakdownItem[];
  referrers: BreakdownItem[];
  devices: BreakdownItem[];
  browsers: BreakdownItem[];
  operatingSystems: BreakdownItem[];
  recentVisitors: VisitorRecord[];
  recentEvents: AnalyticsEvent[];
}
