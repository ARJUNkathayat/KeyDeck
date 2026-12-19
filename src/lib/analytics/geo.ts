import crypto from "node:crypto";

export interface GeoInfo {
  country: string;
  countryCode: string;
  region: string;
  city: string;
}

export interface ParsedUA {
  browser: string;
  os: string;
  device: "Desktop" | "Mobile" | "Tablet" | "Bot";
}

const geoCache = new Map<string, { data: GeoInfo; expiresAt: number }>();

function safeDecode(value: string | null): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

export function isPrivateOrLocalIp(ip: string): boolean {
  if (!ip || ip === "local" || ip === "::1" || ip === "localhost") return true;
  const clean = ip.replace(/^::ffff:/, "");
  if (clean === "127.0.0.1") return true;
  if (clean.startsWith("10.") || clean.startsWith("192.168.")) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)) return true;
  if (clean.startsWith("fc") || clean.startsWith("fd") || clean.startsWith("fe80")) return true;
  return false;
}

export function hashIp(ip: string): string {
  const salt = process.env.ADMIN_SESSION_SECRET || "keydeck-analytics-salt-v1";
  return crypto.createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 12);
}

export function extractGeoFromHeaders(req: Request): GeoInfo | null {
  const vercelCountry = safeDecode(req.headers.get("x-vercel-ip-country"));
  const cfCountry = safeDecode(req.headers.get("cf-ipcountry"));
  const rawCode = (vercelCountry || cfCountry).toUpperCase();

  if (!rawCode || rawCode === "XX" || rawCode === "T1") return null;

  const region =
    safeDecode(req.headers.get("x-vercel-ip-country-region")) ||
    safeDecode(req.headers.get("cf-region")) ||
    "";
  const city =
    safeDecode(req.headers.get("x-vercel-ip-city")) ||
    safeDecode(req.headers.get("cf-ipcity")) ||
    "";

  let countryName = rawCode;
  try {
    const display = new Intl.DisplayNames(["en"], { type: "region" });
    countryName = display.of(rawCode) || rawCode;
  } catch {
    countryName = rawCode;
  }

  return {
    country: countryName,
    countryCode: rawCode,
    region: region || "Unknown",
    city: city || "Unknown",
  };
}

export async function resolveGeo(req: Request, ip: string): Promise<GeoInfo> {
  const fromHeaders = extractGeoFromHeaders(req);
  if (fromHeaders) return fromHeaders;

  if (isPrivateOrLocalIp(ip)) {
    return {
      country: "Local Network",
      countryCode: "LOCAL",
      region: "Development",
      city: "Localhost",
    };
  }

  const cached = geoCache.get(ip);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1600);
    const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timeout);

    if (res.ok) {
      const json = (await res.json()) as {
        success?: boolean;
        country?: string;
        country_code?: string;
        region?: string;
        city?: string;
      };
      if (json.success && json.country) {
        const info: GeoInfo = {
          country: json.country,
          countryCode: (json.country_code || "UN").toUpperCase(),
          region: json.region || "Unknown",
          city: json.city || "Unknown",
        };
        geoCache.set(ip, { data: info, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
        return info;
      }
    }
  } catch {
    // Graceful fallback if outbound geo lookup times out or fails
  }

  return {
    country: "Unknown",
    countryCode: "UN",
    region: "Unknown",
    city: "Unknown",
  };
}

export function parseUserAgent(uaRaw: string | null): ParsedUA {
  const ua = uaRaw || "";
  if (/bot|crawler|spider|preview|lighthouse|headless/i.test(ua)) {
    return { browser: "Bot", os: "Automated", device: "Bot" };
  }

  let device: ParsedUA["device"] = "Desktop";
  if (/ipad|tablet|playbook|silk/i.test(ua)) {
    device = "Tablet";
  } else if (/mobile|iphone|ipod|android.*mobile|windows phone/i.test(ua)) {
    device = "Mobile";
  }

  let os = "Other";
  if (/windows nt/i.test(ua)) os = "Windows";
  else if (/mac os x|macintosh/i.test(ua)) os = "macOS";
  else if (/android/i.test(ua)) os = "Android";
  else if (/iphone|ipad|ipod/i.test(ua)) os = "iOS";
  else if (/linux/i.test(ua)) os = "Linux";
  else if (/cros/i.test(ua)) os = "ChromeOS";

  let browser = "Other";
  if (/edg\//i.test(ua)) browser = "Edge";
  else if (/opr\/|opera/i.test(ua)) browser = "Opera";
  else if (/firefox\//i.test(ua)) browser = "Firefox";
  else if (/chrome\/|crios\//i.test(ua)) browser = "Chrome";
  else if (/safari\//i.test(ua) && !/chrome/i.test(ua)) browser = "Safari";

  return { browser, os, device };
}

export function normalizeReferrer(raw: string | undefined): string {
  if (!raw) return "Direct";
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    if (!host || host === "localhost" || host === "127.0.0.1" || host === "keydeck.cv") {
      return "Direct";
    }
    return host;
  } catch {
    return "Direct";
  }
}
