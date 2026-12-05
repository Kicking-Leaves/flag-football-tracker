import type { ReactNode } from "react";
import Link from "next/link";
import { playerLabel } from "@/lib/types";
import type { PlayerStats } from "@/lib/types";

type Cell = string | number | ReactNode;

interface StatsTableProps {
  title: string;
  headers: string[];
  rows: Cell[][];
}

/** A player's stats with their roster id, so names can link to the player page. */
export type PlayerStatsWithId = PlayerStats & { id?: string };

/** The name cell: a link to the player page when we know where it is. */
function nameCell(p: PlayerStatsWithId, href?: (id: string) => string): Cell {
  if (!href || !p.id) return playerLabel(p);
  return (
    <Link href={href(p.id)} className="text-blue-700 underline decoration-blue-200 underline-offset-2">
      {playerLabel(p)}
    </Link>
  );
}

export default function StatsTable({ title, headers, rows }: StatsTableProps) {
  if (rows.length === 0) return null;
  return (
    <div className="mb-4 rounded-2xl bg-white p-6 shadow-xl">
      <h3 className="mb-4 text-xl font-bold text-gray-800">{title}</h3>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-gray-100">
            <tr>
              {headers.map((h) => (
                <th key={h} className="p-3 text-left font-bold text-gray-700">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-b border-gray-100">
                {row.map((cell, j) => (
                  <td key={j} className="p-3 font-semibold">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------- Convenience row builders ----------

export function passingRows(
  players: PlayerStatsWithId[],
  href?: (id: string) => string,
): Cell[][] {
  return players
    .filter((p) => p.offense.passAttempts > 0)
    .map((p) => [
      nameCell(p, href),
      p.offense.completions,
      p.offense.passAttempts,
      p.offense.passingYards,
      p.offense.passingTouchdowns ?? 0,
      p.offense.interceptions,
    ]);
}

export function rushingRows(
  players: PlayerStatsWithId[],
  href?: (id: string) => string,
): Cell[][] {
  return players
    .filter((p) => p.offense.rushAttempts > 0)
    .map((p) => [
      nameCell(p, href),
      p.offense.rushAttempts,
      p.offense.rushingYards,
      p.offense.rushingTouchdowns ?? 0,
    ]);
}

export function receivingRows(
  players: PlayerStatsWithId[],
  href?: (id: string) => string,
): Cell[][] {
  return players
    .filter((p) => p.offense.receptions > 0)
    .map((p) => [
      nameCell(p, href),
      p.offense.receptions,
      p.offense.receivingYards,
      p.offense.receivingTouchdowns ?? 0,
    ]);
}

export function defenseRows(
  players: PlayerStatsWithId[],
  href?: (id: string) => string,
): Cell[][] {
  return players
    .filter(
      (p) =>
        p.defense.flagPulls > 0 ||
        p.defense.interceptions > 0 ||
        p.defense.tacklesForLoss > 0 ||
        p.defense.passDeflections > 0 ||
        (p.defense.sacks ?? 0) > 0 ||
        (p.defense.fumbleRecoveries ?? 0) > 0 ||
        (p.defense.touchdowns ?? 0) > 0,
    )
    .map((p) => [
      nameCell(p, href),
      p.defense.flagPulls,
      p.defense.tacklesForLoss,
      p.defense.sacks ?? 0,
      p.defense.interceptions,
      p.defense.passDeflections,
      p.defense.fumbleRecoveries ?? 0,
      p.defense.touchdowns ?? 0,
    ]);
}
