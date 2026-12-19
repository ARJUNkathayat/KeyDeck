import crypto from "node:crypto";
import { cookies } from "next/headers";

export const ADMIN_COOKIE_NAME = "kd_admin_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export function getAdminCredentials(): {
  username: string;
  password: string | null;
  usingDevFallback: boolean;
} {
  const username = (process.env.ADMIN_USERNAME || "admin").trim();
  const configuredPassword = process.env.ADMIN_PASSWORD?.trim();

  if (configuredPassword) {
    return { username, password: configuredPassword, usingDevFallback: false };
  }

  if (process.env.NODE_ENV !== "production") {
    return { username, password: "admin123", usingDevFallback: true };
  }

  return { username, password: null, usingDevFallback: false };
}

function getSigningSecret(): string | null {
  const explicit = process.env.ADMIN_SESSION_SECRET?.trim();
  if (explicit) return explicit;
  const creds = getAdminCredentials();
  if (creds.password) {
    return crypto
      .createHash("sha256")
      .update(`keydeck-admin-hmac:${creds.username}:${creds.password}`)
      .digest("hex");
  }
  return null;
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAdminLogin(inputUsername: string, inputPassword: string): {
  ok: boolean;
  reason?: string;
} {
  const creds = getAdminCredentials();
  if (!creds.password) {
    return {
      ok: false,
      reason: "ADMIN_PASSWORD is not configured on the server environment.",
    };
  }
  const userMatch = timingSafeEqualString(inputUsername.trim(), creds.username);
  const passMatch = timingSafeEqualString(inputPassword, creds.password);
  if (!userMatch || !passMatch) {
    return { ok: false, reason: "Invalid username or password." };
  }
  return { ok: true };
}

export function createSessionToken(username: string): string {
  const secret = getSigningSecret();
  if (!secret) throw new Error("Admin session secret unavailable");
  const payload = Buffer.from(
    JSON.stringify({
      u: username,
      exp: Date.now() + SESSION_TTL_MS,
    })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!token) return false;
  const secret = getSigningSecret();
  if (!secret) return false;

  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  if (!timingSafeEqualString(sig, expectedSig)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      u?: string;
      exp?: number;
    };
    if (!parsed.exp || parsed.exp < Date.now()) return false;
    const creds = getAdminCredentials();
    return Boolean(parsed.u && timingSafeEqualString(parsed.u, creds.username));
  } catch {
    return false;
  }
}

export async function isAdminAuthenticated(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export function buildAdminCookieHeader(token: string): {
  name: string;
  value: string;
  httpOnly: boolean;
  sameSite: "lax";
  secure: boolean;
  path: string;
  maxAge: number;
} {
  return {
    name: ADMIN_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  };
}
