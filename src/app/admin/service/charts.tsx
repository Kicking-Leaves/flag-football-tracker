"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

// Reference categorical palette, slots 1-3 (validated as a set, all pairs).
export const SERIES_COLORS = ["#2a78d6", "#eb6834", "#1baf7a"] as const;
const BAR = "#2a78d6";
const GRID = "#e5e7eb";
const INK_MUTED = "#6b7280";

export function shortDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function longDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

export function compact(n: number): string {
  if (n >= 10_000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}K`;
  return n.toLocaleString("en-US");
}

/** A round axis maximum at or above the data's. */
function niceMax(max: number): number {
  if (max <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * pow).find((s) => s * 4 >= max) ?? pow * 10;
  return step * 4;
}

function useWidth<T extends HTMLElement>(initial: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export interface LineSeries {
  name: string;
  color: string;
  values: number[];
}

/** Lines over days, with a crosshair readout of every series. */
export function LineChart({ days, series, height = 220 }: { days: string[]; series: LineSeries[]; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>(640);
  const [hover, setHover] = useState<number | null>(null);
  const m = { left: 32, right: 48, top: 10, bottom: 22 };
  const plotW = Math.max(width - m.left - m.right, 10);
  const plotH = height - m.top - m.bottom;
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const n = days.length;
  const x = (i: number) => m.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => m.top + plotH - (v / max) * plotH;
  const ticks = [0, 1, 2, 3, 4].map((t) => (max / 4) * t);

  // End labels, nudged apart so they don't overlap.
  const ends = series
    .map((s) => ({ name: s.name, y: y(s.values[n - 1] ?? 0) }))
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 12);

  function pick(e: PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    const i = Math.round(((px - m.left) / plotW) * (n - 1));
    setHover(Math.min(Math.max(i, 0), n - 1));
  }
  function key(e: KeyboardEvent<SVGSVGElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setHover((h) => Math.min(Math.max((h ?? n - 1) + (e.key === "ArrowRight" ? 1 : -1), 0), n - 1));
  }

  const tipLeft = hover === null ? 0 : Math.min(Math.max(x(hover) - 80, 0), Math.max(width - 160, 0));

  return (
    <div ref={ref} className="relative">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`${series.map((s) => s.name).join(", ")} by day`}
        tabIndex={0}
        onPointerMove={pick}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setHover(n - 1)}
        onBlur={() => setHover(null)}
        onKeyDown={key}
        className="block touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.left} x2={m.left + plotW} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
            <text x={m.left - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill={INK_MUTED}>
              {compact(t)}
            </text>
          </g>
        ))}
        {[0, Math.floor((n - 1) / 2), n - 1]
          .filter((i, k, all) => n > 0 && all.indexOf(i) === k)
          .map((i) => (
            <text
              key={i}
              x={x(i)}
              y={height - 6}
              fontSize={11}
              fill={INK_MUTED}
              textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
            >
              {shortDay(days[i])}
            </text>
          ))}
        {series.map((s) => (
          <path
            key={s.name}
            d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("")}
            fill="none"
            stroke={s.color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {ends.map((e) => (
          <text key={e.name} x={m.left + plotW + 6} y={e.y + 4} fontSize={11} fontWeight={600} fill="#374151">
            {e.name}
          </text>
        ))}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={m.top} y2={m.top + plotH} stroke="#9ca3af" strokeWidth={1} />
            {series.map((s) => (
              <circle
                key={s.name}
                cx={x(hover)}
                cy={y(s.values[hover] ?? 0)}
                r={4}
                fill={s.color}
                stroke="#ffffff"
                strokeWidth={2}
              />
            ))}
          </g>
        )}
      </svg>
      {hover !== null && (
        <div
          className="pointer-events-none absolute top-0 w-40 rounded-lg border border-gray-200 bg-white p-2 text-xs shadow-lg"
          style={{ left: tipLeft }}
        >
          <p className="mb-1 font-semibold text-gray-700">{longDay(days[hover])}</p>
          {series.map((s) => (
            <p key={s.name} className="flex items-center gap-2">
              <span className="inline-block h-0.5 w-3 rounded" style={{ background: s.color }} />
              <strong className="text-gray-900">{compact(s.values[hover] ?? 0)}</strong>
              <span className="text-gray-500">{s.name}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** A small daily bar chart: the title shows the period total, or the day under the pointer. */
export function MiniBars({
  title,
  days,
  values,
  total,
  totalLabel = "total",
}: {
  title: string;
  days: string[];
  values: number[];
  total?: number;
  totalLabel?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(260);
  const [hover, setHover] = useState<number | null>(null);
  const height = 64;
  const n = values.length;
  const max = Math.max(1, ...values);
  const gap = n > 45 ? 1 : 2;
  const barW = Math.max((width - gap * (n - 1)) / Math.max(n, 1), 1);
  const sum = total ?? values.reduce((a, b) => a + b, 0);

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-gray-700">{title}</p>
        <p className="text-right text-xs text-gray-500">
          {hover === null ? (
            <>
              <strong className="text-base text-gray-900">{compact(sum)}</strong> {totalLabel}
            </>
          ) : (
            <>
              <strong className="text-base text-gray-900">{compact(values[hover])}</strong> {shortDay(days[hover])}
            </>
          )}
        </p>
      </div>
      <div ref={ref} className="mt-2">
        <svg width={width} height={height} role="img" aria-label={`${title} by day`} className="block">
          <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} stroke={GRID} />
          {values.map((v, i) => {
            const h = v ? Math.max((v / max) * (height - 2), 2) : 0;
            const x0 = i * (barW + gap);
            const r = Math.min(2, barW / 2, h);
            const top = height - h;
            return (
              <g key={days[i]}>
                {h > 0 && (
                  <path
                    d={`M${x0},${height}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + barW - r}Q${x0 + barW},${top} ${x0 + barW},${top + r}V${height}Z`}
                    fill={BAR}
                    opacity={hover === null || hover === i ? 1 : 0.45}
                  />
                )}
                <rect
                  x={x0 - gap / 2}
                  y={0}
                  width={barW + gap}
                  height={height}
                  fill="transparent"
                  onPointerEnter={() => setHover(i)}
                  onPointerLeave={() => setHover(null)}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

/** One whole split into parts (thin, no text; the legend beside it carries the numbers). */
export function SegmentBar({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (!total) return <div className="h-2 rounded-full bg-gray-100" />;
  return (
    <div className="flex h-2 gap-0.5 overflow-hidden rounded-full">
      {parts
        .filter((p) => p.value > 0)
        .map((p) => (
          <div key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />
        ))}
    </div>
  );
}
