"use client";

import { useEffect, type RefObject } from "react";

/**
 * iPhone Safari (notably iOS 26) can get the bottom of the screen wrong after
 * a select's picker wheel or the keyboard closes: a `position: fixed;
 * bottom: 0` bar stays where the bottom was while the picker was up, and the
 * page below it may not be drawn, until the next scroll. Whenever a field
 * gives up focus or a picker sets a value, this scrolls the page by a pixel
 * and back (invisible) and changes the bar's style, which makes Safari
 * measure the screen and place the bar again. It runs right away and again
 * after the picker's closing animation.
 */
export function useBottomBarRepair(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let flip = false;

    const nudge = () => {
      // While typing, the keyboard really is covering the bottom: leave it.
      // (A select keeps focus after its picker closes, so it doesn't count.)
      const typing = document.activeElement?.matches(
        'input:not([type="button"], [type="checkbox"], [type="radio"], [type="range"], [type="submit"]), textarea, [contenteditable]',
      );
      if (typing) return;
      const y = window.scrollY;
      // Up a pixel unless already at the top (down can't move at the bottom).
      window.scrollTo(window.scrollX, y > 0 ? y - 1 : y + 1);
      window.scrollTo(window.scrollX, y);
      const el = ref.current;
      if (el) {
        flip = !flip;
        // Any change to a positioning property makes Safari recompute; the
        // two values look identical.
        el.style.transform = flip ? "translateZ(0)" : "translate3d(0, 0, 0)";
      }
    };
    const soon = () => {
      timers.forEach(clearTimeout);
      timers.length = 0;
      requestAnimationFrame(nudge);
      for (const ms of [150, 500]) timers.push(setTimeout(nudge, ms));
    };

    // Only when a picker or keyboard closes: the visible area also changes
    // as Safari's toolbar shrinks mid-scroll, and nudging then would stop
    // the scroll.
    document.addEventListener("focusout", soon, true);
    document.addEventListener("change", soon, true);
    return () => {
      document.removeEventListener("focusout", soon, true);
      document.removeEventListener("change", soon, true);
      timers.forEach(clearTimeout);
    };
  }, [ref, active]);
}
