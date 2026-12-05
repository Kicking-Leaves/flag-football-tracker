// Game dates: forms use the device's local calendar day, never UTC.

/** "2026-12-05" for the local day of `d` (a date input's value). */
export function localDateInput(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The stored timestamp for a date input's day: local noon, so it shows as that day everywhere in the US. */
export function gameDateFromInput(value: string): string {
  return new Date(`${value}T12:00:00`).toISOString();
}
