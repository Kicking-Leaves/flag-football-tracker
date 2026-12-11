"use client";

import { useState } from "react";

/**
 * A typed yard line. While focused it keeps what's being typed (so the box
 * can be cleared and retyped), selects the old number on tap so typing
 * replaces it, and only clamps to [min, max] when you leave the box.
 */
export default function YardInput({
  value,
  onChange,
  min,
  max,
  label,
  className,
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  label: string;
  className: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (n: number) => Math.max(min, Math.min(max, n));
  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      enterKeyHint="done"
      value={draft ?? String(value)}
      onFocus={(e) => {
        setDraft(String(value));
        const el = e.currentTarget;
        // iOS ignores select() during focus; do it on the next frame.
        requestAnimationFrame(() => el.select());
      }}
      onChange={(e) => {
        const text = e.target.value.replace(/\D/g, "").slice(0, 2);
        setDraft(text);
        const n = parseInt(text, 10);
        if (Number.isFinite(n) && n >= min && n <= max) onChange(n);
      }}
      onBlur={() => {
        const n = parseInt(draft ?? "", 10);
        if (Number.isFinite(n)) onChange(clamp(n));
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      aria-label={label}
      className={className}
    />
  );
}
