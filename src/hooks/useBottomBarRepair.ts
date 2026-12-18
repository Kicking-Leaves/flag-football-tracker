"use client";

import { useEffect, type RefObject } from "react";

/**
 * iPhone Safari can strand a `position: fixed; bottom: 0` bar mid-screen after
 * a select's picker wheel or the keyboard closes: it stays where the bottom of
 * the screen was while the picker was up, until the next scroll. Whenever the
 * visible area changes or a field gives up focus, this changes the bar's
 * style so Safari works out its position again (once right away and once after
 * the picker's closing animation).
 */
export function useBottomBarRepair(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let flip = false;
    const nudge = () => {
      const el = ref.current;
      if (!el) return;
      flip = !flip;
      // Any change to a positioning property makes Safari recompute; the two
      // values look identical.
      el.style.transform = flip ? "translateZ(0)" : "translate3d(0, 0, 0)";
    };
    const soon = () => {
      nudge();
      timers.forEach(clearTimeout);
      timers.length = 0;
      for (const ms of [100, 400]) timers.push(setTimeout(nudge, ms));
    };

    const vv = window.visualViewport;
    vv?.addEventListener("resize", soon);
    document.addEventListener("focusout", soon, true);
    document.addEventListener("change", soon, true);
    return () => {
      vv?.removeEventListener("resize", soon);
      document.removeEventListener("focusout", soon, true);
      document.removeEventListener("change", soon, true);
      timers.forEach(clearTimeout);
    };
  }, [ref, active]);
}
