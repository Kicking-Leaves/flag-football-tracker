"use client";

import { useEffect } from "react";

/** What counts as pressable: buttons, links and things acting as buttons. */
const PRESSABLE = 'button, a[href], [role="button"], summary, input[type="button"], input[type="submit"]';

/** Long enough to see on a quick tap, which is over in well under 100 ms. */
const MIN_PRESS_MS = 150;

/**
 * Marks whatever is being pressed with data-pressed (styled in globals.css),
 * so every tap shows it registered even when the action takes a moment.
 * iPhone Safari often skips :active on a tap, and a fast tap ends before
 * :active is visible, hence a minimum time rather than plain CSS.
 */
export default function PressFeedback() {
  useEffect(() => {
    let pressed: HTMLElement | null = null;
    let since = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const release = (el: HTMLElement) => {
      delete el.dataset.pressed;
      if (pressed === el) pressed = null;
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const el = (e.target as Element | null)?.closest<HTMLElement>(PRESSABLE);
      if (!el || el.matches(":disabled, [aria-disabled='true']")) return;
      clearTimeout(timer);
      if (pressed && pressed !== el) release(pressed);
      pressed = el;
      since = performance.now();
      el.dataset.pressed = "";
    };

    const onUp = () => {
      const el = pressed;
      if (!el) return;
      const left = MIN_PRESS_MS - (performance.now() - since);
      if (left <= 0) release(el);
      else timer = setTimeout(() => release(el), left);
    };

    // A finger that starts on a button and then scrolls the page isn't a press.
    const onCancel = () => {
      clearTimeout(timer);
      if (pressed) release(pressed);
    };

    document.addEventListener("pointerdown", onDown, { capture: true, passive: true });
    document.addEventListener("pointerup", onUp, { capture: true, passive: true });
    document.addEventListener("pointercancel", onCancel, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onDown, { capture: true });
      document.removeEventListener("pointerup", onUp, { capture: true });
      document.removeEventListener("pointercancel", onCancel, { capture: true });
    };
  }, []);

  return null;
}
