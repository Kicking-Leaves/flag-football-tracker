// The plays one player was in, for the player page and its film links.
// Pure functions only.

import type { GameState, Play } from "@/lib/types";
import { isMarker } from "@/lib/game-engine";
import { describePlayType, describeResult, isNoPlay } from "@/lib/csv";
import { playLabel } from "@/lib/film/sync";

export interface PlayerPlay {
  /** Log entry id: the film page opens this play with ?play=<id>. */
  id: number;
  /** "Play 12 (2nd & 6)", numbered like the film page (markers skipped). */
  label: string;
  /** "Pass · Complete; First down · +12 yds". */
  description: string;
  /** What this player did: "Caught it", "Flag pull", … */
  roles: string[];
  /** The play was logged with a time, so it can be found on film. */
  timed: boolean;
  touchdown: boolean;
  /** What happened, from this player's side, for the result filters. */
  results: PlayResult[];
}

/** Result filters on the player page, in the order they're shown. */
export const PLAY_RESULTS = [
  { key: "td", label: "TD" },
  { key: "first-down", label: "1st down" },
  { key: "big", label: "20+ yds" },
  { key: "catch", label: "Catch" },
  { key: "incomplete", label: "Incomplete" },
  { key: "int", label: "INT" },
  { key: "sack", label: "Sack" },
  { key: "tfl", label: "TFL" },
  { key: "flag-pull", label: "Flag pull" },
  { key: "pd", label: "PD" },
  { key: "fumble", label: "Fumble" },
] as const;

export type PlayResult = (typeof PLAY_RESULTS)[number]["key"];

/** What happened on `e`, as it concerns `playerId` (who was in the play). */
export function playResults(e: Play, playerId: string): PlayResult[] {
  const out: PlayResult[] = [];
  const onOffense = e.passer === playerId || e.receiver === playerId || e.rusher === playerId;
  const onDefense = e.defender === playerId || e.defender2 === playerId;
  const noPlay = isNoPlay(e);
  const isPass = e.playType === "pass";
  const sack = Boolean(e.sack) || e.playType === "coverage_sack";
  // Touchdowns this player's side scored, not ones given up.
  if ((onOffense && e.touchdown && !noPlay) || (onDefense && (e.interceptionReturnTD || e.fumbleReturnTD))) out.push("td");
  if (onOffense && e.firstDown && !noPlay) out.push("first-down");
  if (onOffense && !noPlay && !sack && (e.playType === "run" || (isPass && e.complete)) && e.yards >= 20) out.push("big");
  if (e.receiver === playerId && isPass && e.complete && !sack && !noPlay) out.push("catch");
  if ((e.passer === playerId || e.receiver === playerId) && isPass && !e.complete && !sack && !e.interception) {
    out.push("incomplete");
  }
  if (e.interception && (e.passer === playerId || onDefense)) out.push("int");
  if (sack && (e.passer === playerId || onDefense)) out.push("sack");
  if (onDefense && e.flagPull && e.yards < 0 && !sack) out.push("tfl");
  if (onDefense && e.flagPull) out.push("flag-pull");
  if (onDefense && e.passDeflection) out.push("pd");
  if (onOffense && e.fumble) out.push("fumble");
  return out;
}

function yardsText(e: Play): string {
  if (e.playType !== "pass" && e.playType !== "run") return "";
  if (e.sack && e.sackType === "coverage") return "";
  if (e.playType === "pass" && !e.sack && !e.complete) return "";
  if (isNoPlay(e)) return "";
  return `${e.yards >= 0 ? "+" : ""}${e.yards} yds`;
}

/** What `playerId` did on this entry, or [] if they weren't in it. */
export function rolesOnPlay(e: Play, playerId: string): string[] {
  const roles: string[] = [];
  if (e.passer === playerId) roles.push(e.sack ? "Sacked" : e.interception ? "Threw an interception" : "Threw it");
  if (e.receiver === playerId) roles.push("Caught it");
  if (e.rusher === playerId) roles.push("Ran it");
  const shared = Boolean(e.defender2);
  if (e.defender === playerId || e.defender2 === playerId) {
    if (e.interception) roles.push("Interception");
    else if (e.sack) roles.push(shared ? "Shared sack" : "Sack");
    else if (e.passDeflection) roles.push("Pass deflection");
    else if (e.flagPull) roles.push(shared ? "Shared flag pull" : "Flag pull");
    else roles.push("Defender");
  }
  return roles;
}

export function playerPlays(state: GameState | null | undefined, playerId: string): PlayerPlay[] {
  const out: PlayerPlay[] = [];
  let number = 0;
  for (const e of state?.plays ?? []) {
    if (isMarker(e)) continue;
    number += 1;
    const roles = rolesOnPlay(e, playerId);
    if (!roles.length) continue;
    const result = describeResult(e);
    out.push({
      id: e.id,
      label: playLabel(number, e),
      description: [describePlayType(e), result, yardsText(e)].filter(Boolean).join(" · "),
      roles,
      timed: Boolean(e.recordedAt),
      touchdown: Boolean(e.touchdown || e.interceptionReturnTD || e.fumbleReturnTD),
      results: playResults(e, playerId),
    });
  }
  return out;
}
