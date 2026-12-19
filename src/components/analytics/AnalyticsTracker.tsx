"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

const VID_KEY = "kd_visitor_id_v1";

function getOrCreateVisitorId(): string {
  try {
    const existing = window.localStorage.getItem(VID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,80}$/.test(existing)) {
      return existing;
    }
    const created =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `v_${crypto.randomUUID().replace(/-/g, "")}`
        : `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(VID_KEY, created);
    return created;
  } catch {
    return `v_anon_${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function AnalyticsTracker() {
  const pathname = usePathname();
  const lastSentRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname) return;
    if (pathname.startsWith("/admin") || pathname.startsWith("/api")) return;
    if (lastSentRef.current === pathname) return;
    lastSentRef.current = pathname;

    const visitorId = getOrCreateVisitorId();
    const payload = JSON.stringify({
      visitorId,
      path: pathname,
      referrer: typeof document !== "undefined" ? document.referrer : "",
    });

    try {
      if (navigator.sendBeacon) {
        const blob = new Blob([payload], { type: "application/json" });
        const sent = navigator.sendBeacon("/api/analytics/track", blob);
        if (sent) return;
      }
    } catch {
      // Fallback to fetch below
    }

    void fetch("/api/analytics/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {
      // Non-blocking analytics failure
    });
  }, [pathname]);

  return null;
}
