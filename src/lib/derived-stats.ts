// Stats counted from a game's play log rather than stored counters: sacks,
// fumbles and touchdowns by kind. The log is the source of truth (games are rebuilt from it after
// edits), and counting from it lets older games' coverage sacks count too.

import type { FumbleStats, GameState, PlayerStats, SackStats } from "./types";
import { flagPullCredits, isCoverageSack, isPlayerSack, isMarker } from "./game-engine";

export function emptySackStats(): SackStats {
  return { playerSacks: 0, coverageSacks: 0, sackedAllowed: 0, coverageSacksAllowed: 0 };
}

export function emptyFumbleStats(): FumbleStats {
  return { fumbles: 0, fumblesLost: 0, recoveries: 0 };
}

export function addSackStats(into: SackStats, from: SackStats): void {
  into.playerSacks += from.playerSacks;
  into.coverageSacks += from.coverageSacks;
  into.sackedAllowed += from.sackedAllowed;
  into.coverageSacksAllowed += from.coverageSacksAllowed;
}

export function addFumbleStats(into: FumbleStats, from: FumbleStats): void {
  into.fumbles += from.fumbles;
  into.fumblesLost += from.fumblesLost;
  into.recoveries += from.recoveries;
}

export { isCoverageSack, isPlayerSack };

/** Team sack totals plus player sacks by roster id (a shared sack is half each). */
export function gameSackStats(gd: Pick<GameState, "plays">): {
  team: SackStats;
  byPlayer: Record<string, number>;
} {
  const team = emptySackStats();
  const byPlayer: Record<string, number> = {};
  for (const p of gd.plays ?? []) {
    const defending = p.possession === "opponent";
    if (isCoverageSack(p)) {
      if (defending) team.coverageSacks++;
      else team.coverageSacksAllowed++;
    } else if (isPlayerSack(p)) {
      if (defending) {
        team.playerSacks++;
        for (const [id, share] of flagPullCredits(p)) byPlayer[id] = (byPlayer[id] ?? 0) + share;
      } else {
        team.sackedAllowed++;
      }
    }
  }
  return { team, byPlayer };
}

/** Our fumbles and fumbles lost, plus fumbles our defense caught (by roster id). */
export function gameFumbleStats(gd: Pick<GameState, "plays">): {
  team: FumbleStats;
  byPlayer: Record<string, number>;
} {
  const team = emptyFumbleStats();
  const byPlayer: Record<string, number> = {};
  for (const p of gd.plays ?? []) {
    if (!p.fumble || (p.playType !== "pass" && p.playType !== "run")) continue;
    if (p.possession === "team") {
      team.fumbles++;
      if (p.fumble === "lost") team.fumblesLost++;
    } else if (p.fumble === "lost") {
      team.recoveries++;
      if (p.defender) byPlayer[p.defender] = (byPlayer[p.defender] ?? 0) + 1;
    }
  }
  return { team, byPlayer };
}

/**
 * Interceptions and lost fumbles returned for a touchdown. Ours: our defense
 * scored (by the player who made the pick or caught the fumble). Allowed: the
 * other team returned one of ours.
 */
export function gameReturnTouchdowns(gd: Pick<GameState, "plays">): {
  ours: number;
  allowed: number;
  byPlayer: Record<string, number>;
} {
  let ours = 0;
  let allowed = 0;
  const byPlayer: Record<string, number> = {};
  for (const p of gd.plays ?? []) {
    if (!p.interceptionReturnTD && !(p.fumble === "lost" && p.fumbleReturnTD)) continue;
    if (p.possession === "opponent") {
      ours++;
      if (p.defender) byPlayer[p.defender] = (byPlayer[p.defender] ?? 0) + 1;
    } else if (p.possession === "team") {
      allowed++;
    }
  }
  return { ours, allowed, byPlayer };
}

export interface TouchdownCounts {
  passing: number;
  rushing: number;
  receiving: number;
}

/**
 * Our offense's touchdowns by player (roster id) and kind: a touchdown pass is
 * one for the passer and one for the receiver; a run is the rusher's. Tries and
 * defensive returns aren't offensive touchdowns. Mirrors recordPlay's crediting.
 */
export function gameTouchdownStats(gd: Pick<GameState, "plays">): Record<string, TouchdownCounts> {
  const out: Record<string, TouchdownCounts> = {};
  const add = (id: string | null | undefined, kind: keyof TouchdownCounts) => {
    if (!id) return;
    out[id] ??= { passing: 0, rushing: 0, receiving: 0 };
    out[id][kind]++;
  };
  for (const p of gd.plays ?? []) {
    if (isMarker(p) || p.possession !== "team" || !p.touchdown || p.interception) continue;
    if (p.isPointAfter || p.isOvertimeConversion) continue;
    if (p.playType === "pass") {
      if (isCoverageSack(p) || isPlayerSack(p)) continue;
      add(p.passer, "passing");
      if (p.complete) add(p.receiver, "receiving");
    } else if (p.playType === "run") {
      add(p.rusher, "rushing");
    }
  }
  return out;
}

/**
 * The game's player stats with sacks, fumble recoveries and touchdowns by
 * kind filled in from the play log.
 */
export function playerStatsWithDerived(
  gd: Pick<GameState, "plays" | "playerStats">,
): Record<string, PlayerStats> {
  const sacks = gameSackStats(gd).byPlayer;
  const recoveries = gameFumbleStats(gd).byPlayer;
  const tds = gameTouchdownStats(gd);
  const returnTds = gameReturnTouchdowns(gd).byPlayer;
  const out: Record<string, PlayerStats> = {};
  for (const [id, ps] of Object.entries(gd.playerStats ?? {})) {
    const td = tds[id];
    out[id] = {
      ...ps,
      offense: {
        ...ps.offense,
        passingTouchdowns: td?.passing ?? 0,
        rushingTouchdowns: td?.rushing ?? 0,
        receivingTouchdowns: td?.receiving ?? 0,
      },
      defense: {
        ...ps.defense,
        sacks: sacks[id] ?? 0,
        fumbleRecoveries: recoveries[id] ?? 0,
        touchdowns: returnTds[id] ?? 0,
      },
    };
  }
  return out;
}

/**
 * Adds one stat line into a running total, every counter (including the
 * optional play-log ones), so a new stat can't be left out of a total.
 */
export function addPlayerStats(into: PlayerStats, from: PlayerStats): void {
  for (const side of ["offense", "defense"] as const) {
    const a = into[side] as unknown as Record<string, number | undefined>;
    const b = from[side] as unknown as Record<string, number | undefined>;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const v = b[k];
      if (typeof v === "number") a[k] = (a[k] ?? 0) + v;
    }
  }
}
