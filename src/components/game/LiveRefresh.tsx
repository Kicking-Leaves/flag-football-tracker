"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 10_000;

/**
 * Keeps a live game's stats or play-by-play current while someone else scores:
 * reloads the page's data every 10 seconds while it's on screen, and right
 * away when the tab comes back.
 */
export default function LiveRefresh({ className = "" }: { className?: string }) {
  const router = useRouter();
  const [at, setAt] = useState(() => new Date());

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      router.refresh();
      setAt(new Date());
    };
    const timer = setInterval(refresh, EVERY_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);

  return (
    <p className={`inline-flex items-center gap-1.5 text-xs font-semibold ${className}`}>
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
      </span>
      Live · updated {at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}
    </p>
  );
}
