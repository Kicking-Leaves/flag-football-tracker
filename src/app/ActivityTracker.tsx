"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { track, trackError } from "@/lib/activity";

/**
 * Logs page views and browser errors for the service dashboard. Signed-in
 * people only (track() checks). Not on the stream overlay, which runs in OBS
 * and isn't a person using the app.
 */
export default function ActivityTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname || pathname.startsWith("/overlay")) return;
    void track("page_view", {
      path: pathname,
      detail: { installed: window.matchMedia("(display-mode: standalone)").matches },
    });
  }, [pathname]);

  useEffect(() => {
    if (window.location.pathname.startsWith("/overlay")) return;
    const onError = (e: ErrorEvent) => trackError(e.error ?? e.message, "window.onerror");
    const onRejection = (e: PromiseRejectionEvent) => trackError(e.reason, "unhandledrejection");
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}
