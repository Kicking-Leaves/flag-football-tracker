"use client";

import Link from "next/link";
import { useState } from "react";
import { PLAY_RESULTS, type PlayResult, type PlayerPlay } from "@/lib/player-plays";

export interface PlayGroup {
  /** `date` is ready to show. */
  game: { id: string; date: string; kind: string | null; opponent: string };
  plays: PlayerPlay[];
  film: boolean;
}

/**
 * A player's plays, game by game, with filters for what happened (TD, INT,
 * TFL, …). Only results the player actually has are offered.
 */
export default function PlayerPlays({
  teamId,
  playerId,
  groups,
}: {
  teamId: string;
  playerId: string;
  groups: PlayGroup[];
}) {
  const [filter, setFilter] = useState<PlayResult | null>(null);

  const counts = new Map<PlayResult, number>();
  for (const g of groups) for (const p of g.plays) for (const r of p.results) counts.set(r, (counts.get(r) ?? 0) + 1);
  const options = PLAY_RESULTS.filter((o) => counts.has(o.key));
  const total = groups.reduce((n, g) => n + g.plays.length, 0);

  const shown = groups
    .map((g) => ({ ...g, matching: filter ? g.plays.filter((p) => p.results.includes(filter)) : g.plays }))
    .filter((g) => g.matching.length > 0);

  const chip = (active: boolean) =>
    `rounded-full px-3 py-1.5 text-sm font-semibold ${
      active ? "bg-purple-600 text-white" : "bg-gray-100 text-gray-700"
    }`;

  return (
    <>
      {options.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter plays by result">
          <button type="button" aria-pressed={filter === null} onClick={() => setFilter(null)} className={chip(filter === null)}>
            All {total}
          </button>
          {options.map((o) => (
            <button
              key={o.key}
              type="button"
              aria-pressed={filter === o.key}
              onClick={() => setFilter(filter === o.key ? null : o.key)}
              className={chip(filter === o.key)}
            >
              {o.label} {counts.get(o.key)}
            </button>
          ))}
        </div>
      )}
      <div className="space-y-3">
        {shown.map(({ game, plays, matching, film }, i) => (
          // Filtering reopens every game that has a match.
          <details key={`${game.id}:${filter ?? ""}`} open={filter !== null || i === 0} className="rounded-xl border border-gray-100 bg-gray-50">
            <summary className="flex cursor-pointer items-center justify-between gap-3 p-4">
              <span className="min-w-0">
                <span className="block text-xs text-gray-500">
                  {game.date}
                  {game.kind ? ` · ${game.kind}` : ""}
                </span>
                <span className="block font-bold text-gray-800">vs {game.opponent}</span>
              </span>
              <span className="shrink-0 text-sm text-gray-600">
                {filter ? `${matching.length} of ${plays.length}` : plays.length} {plays.length === 1 ? "play" : "plays"}
              </span>
            </summary>
            <div className="border-t border-gray-100 px-4 pb-4 pt-2">
              <div className="mb-2 flex flex-wrap gap-2 text-sm">
                <Link
                  href={`/teams/${teamId}/games/${game.id}/stats`}
                  className="rounded-lg bg-white px-3 py-1.5 font-semibold text-blue-700 shadow-sm"
                >
                  Game stats
                </Link>
                {film && (
                  <Link
                    href={`/teams/${teamId}/games/${game.id}/film/watch?player=${playerId}`}
                    className="rounded-lg bg-gray-900 px-3 py-1.5 font-semibold text-white"
                  >
                    ▶ All {plays.length} on film
                  </Link>
                )}
              </div>
              <ol className="space-y-1.5">
                {matching.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 rounded-lg bg-white p-3 shadow-sm">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-gray-500">{p.label}</p>
                      <p className={`text-sm font-semibold ${p.touchdown ? "text-amber-700" : "text-gray-800"}`}>
                        {p.roles.join(", ")}
                      </p>
                      <p className="text-xs text-gray-600">{p.description}</p>
                    </div>
                    {film && p.timed && (
                      <Link
                        href={`/teams/${teamId}/games/${game.id}/film/watch?play=${p.id}&player=${playerId}`}
                        className="shrink-0 rounded-lg bg-gray-900 px-3 py-2 text-sm font-bold text-white"
                      >
                        ▶ Watch
                      </Link>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </details>
        ))}
      </div>
    </>
  );
}
