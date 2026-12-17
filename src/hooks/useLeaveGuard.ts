"use client";

import { useEffect, useRef } from "react";

/**
 * While `active`, asks before leaving the page: tapping a link to another
 * page, the browser's Back button, and refreshing or closing the tab.
 *
 * Back works by adding one extra entry for the current page, so the first
 * Back lands on it (Next.js just re-shows this page) and we can ask. iPhone
 * Safari doesn't always ask on refresh or close, and its edge swipe can skip
 * the question, so callers should also keep anything unsaved somewhere that
 * survives (see the play draft in PlayEntry).
 */
export function useLeaveGuard(active: boolean, message: string) {
  const messageRef = useRef(message);
  useEffect(() => {
    messageRef.current = message;
  }, [message]);

  useEffect(() => {
    if (!active) return;
    const ask = () => window.confirm(messageRef.current);

    // Links: decide before Next.js sees the click.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const to = new URL(a.href, window.location.href);
      if (to.protocol !== "http:" && to.protocol !== "https:") return; // mailto: etc.
      if (to.origin === window.location.origin && to.pathname === window.location.pathname) return;
      if (ask()) return;
      e.preventDefault();
      e.stopPropagation();
    };

    // Back: a spare entry for this page to land on first.
    // (Marked, so re-running this doesn't stack up more of them.)
    let leaving = false;
    const addSpare = () =>
      window.history.pushState({ ...window.history.state, rrLeaveGuard: true }, "", window.location.href);
    if (!window.history.state?.rrLeaveGuard) addSpare();
    const onPop = () => {
      if (leaving) return;
      if (ask()) {
        leaving = true;
        window.history.back();
      } else {
        addSpare();
      }
    };

    // Refresh, close, or typing another address.
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [active]);
}
