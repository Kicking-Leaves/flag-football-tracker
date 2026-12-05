"use client";

import { useEffect, useRef } from "react";

/**
 * During a live game, keeps the newest play in view: jumps to the bottom on
 * open, and follows each new play unless you've scrolled up to read.
 */
export default function FollowLatest({ count }: { count: number }) {
  const seen = useRef<number | null>(null);

  useEffect(() => {
    const doc = document.documentElement;
    const nearBottom = doc.scrollHeight - (window.scrollY + window.innerHeight) < 400;
    if (seen.current === null) window.scrollTo({ top: doc.scrollHeight });
    else if (count > seen.current && nearBottom) window.scrollTo({ top: doc.scrollHeight, behavior: "smooth" });
    seen.current = count;
  }, [count]);

  return null;
}
