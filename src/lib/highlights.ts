import type { Game } from "./types";

// A team's games at a glance: what's live, what's next, how the last one went.

export interface GameHighlights {
  live: Game[];
  next: Game | null;
  last: Game | null;
}

/** Today's date (yyyy-mm-dd) where the teams play. */
export function todayInWashington(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now);
}

export function gameHighlights(games: Game[], today: string): GameHighlights {
  const day = (g: Game) => g.game_date.slice(0, 10);
  const live = games.filter((g) => g.status === "in_progress");
  const next =
    games
      .filter((g) => g.status === "scheduled" && day(g) >= today)
      .sort((a, b) => day(a).localeCompare(day(b)))[0] ?? null;
  const last =
    games
      .filter((g) => g.status === "completed")
      .sort((a, b) => day(b).localeCompare(day(a)) || (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))[0] ??
    null;
  return { live, next, last };
}

/** "W 21-14", "L 7-20" or "T 14-14", from the team's side. */
export function resultLine(g: Game): string {
  const us = g.game_data?.score?.team ?? 0;
  const them = g.game_data?.score?.opponent ?? 0;
  const letter = g.result === "win" ? "W" : g.result === "loss" ? "L" : g.result === "tie" ? "T" : us > them ? "W" : us < them ? "L" : "T";
  return `${letter} ${us}-${them}`;
}
