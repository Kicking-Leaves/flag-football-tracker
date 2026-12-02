"use client";

import { useEffect, useState } from "react";

/**
 * Log Snap: tap when the ball is snapped. The time is saved with the next
 * play, try or penalty recorded, so film clips start right before the snap
 * however long the scorer takes to enter the play.
 */
export default function LogSnap({
  snapAt,
  onLog,
  onClear,
}: {
  /** The pending snap (ISO time), or null. */
  snapAt: string | null;
  onLog: () => void;
  onClear: () => void;
}) {
  // Seconds since the snap, ticking while one is pending.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!snapAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [snapAt]);

  if (!snapAt) {
    return (
      <button
        type="button"
        onClick={onLog}
        className="mb-4 w-full rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 py-5 text-2xl font-extrabold tracking-wide text-white shadow-xl active:scale-[0.99]"
      >
        Log Snap
      </button>
    );
  }

  const ago = Math.max(0, Math.round((now - Date.parse(snapAt)) / 1000));
  return (
    <div className="mb-4 flex items-center gap-2 rounded-2xl bg-emerald-50 p-3 shadow">
      <div className="min-w-0 flex-1">
        <p className="font-bold text-emerald-800">✓ Snap logged {ago}s ago</p>
        <p className="text-xs text-emerald-700">Saved with the next play you record.</p>
      </div>
      <button
        type="button"
        onClick={onLog}
        className="rounded-xl bg-emerald-600 px-3 py-2 text-sm font-bold text-white"
      >
        Re-log
      </button>
      <button
        type="button"
        onClick={onClear}
        aria-label="Clear snap"
        className="rounded-xl bg-white px-3 py-2 text-sm font-bold text-gray-500"
      >
        ✕
      </button>
    </div>
  );
}
