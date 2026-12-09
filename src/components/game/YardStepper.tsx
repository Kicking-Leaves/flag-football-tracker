"use client";

/** A yard line picker: −5 / −1 / number / +1 / +5, clamped to [min, max]. */
export default function YardStepper({
  value,
  onChange,
  min = 0,
  max = 50,
  label,
  buttonClass = "bg-white",
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  label: string;
  buttonClass?: string;
}) {
  const set = (v: number) => onChange(Math.max(min, Math.min(max, v)));
  const btn = `rounded-lg py-2 font-bold ${buttonClass}`;
  return (
    <div className="grid grid-cols-5 items-center gap-1.5">
      <button type="button" onClick={() => set(value - 5)} className={btn}>−5</button>
      <button type="button" onClick={() => set(value - 1)} className={btn}>−1</button>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          const n = parseInt(e.target.value, 10);
          if (Number.isFinite(n)) set(n);
        }}
        aria-label={label}
        className="w-full rounded-lg border-2 px-1 py-1.5 text-center text-lg font-bold"
      />
      <button type="button" onClick={() => set(value + 1)} className={btn}>+1</button>
      <button type="button" onClick={() => set(value + 5)} className={btn}>+5</button>
    </div>
  );
}
