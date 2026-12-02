// Display formatting for the scoreboard, shared by the in-app Scoreboard and
// the public stream overlay so the two can never drift apart.
//
// Pure functions only — no React, no Supabase. Two adapters feed the same
// formatter: one from the in-memory GameState, one from the flat row returned
// by the rr_get_overlay_scoreboard RPC.

import type { GameState, Possession } from "@/lib/types";
import { awaitingPointAfter, lastTryResult, type TryResult } from "@/lib/game-engine";

/** How long the scoreboard shows a try's result before the next possession. */
export const TRY_RESULT_MS = 5000;

/** Everything a scorebug renders, already formatted for display. */
export interface ScorebugData {
  teamName: string;
  teamScore: number;
  opponentName: string;
  opponentScore: number;
  /** "1st Half", "2nd Half", or "OT 2". */
  periodLabel: string;
  /**
   * The bar's headline slot, always populated: the down and distance while
   * play is live, "FINAL" once the game ends, "TOUCHDOWN" until the try is
   * logged, the try's result ("2-PT TRY: GOOD") for a few seconds after it,
   * "OT TRY" while an overtime conversion is pending, and "PREGAME" before
   * the game is started.
   */
  primaryLabel: string;
  /** "2nd & 7". Null when no down is live (final, or awaiting an OT try). */
  downLabel: string | null;
  /** "Ball on 28 · 1st down at 33" or "Ball on 44 · Goal to go". Null when no down is live. */
  fieldLabel: string | null;
  /** Side with the ball. Null when no down is live. */
  possession: Possession | null;
  final: boolean;
}

/** Flat input shared by both adapters, mirroring the RPC's column set. */
export interface ScorebugInput {
  teamName: string;
  opponentName: string;
  teamScore: number;
  opponentScore: number;
  possession: Possession;
  half: 1 | 2 | "OT";
  overtimeRound: number;
  down: number;
  yardsToGo: number;
  lineOfScrimmage: number;
  firstDownTarget: number;
  completed: boolean;
  awaitingOvertimeConversion: boolean;
  /** A touchdown is waiting for its try. */
  awaitingTry?: boolean;
  /** Show this try's result instead of the next down (for TRY_RESULT_MS after it). */
  tryResult?: TryResult | null;
  /** The game hasn't started (before the toss). */
  pregame?: boolean;
}

/** Row shape returned by the rr_get_overlay_scoreboard Postgres function. */
export interface OverlayScoreboardRow {
  team_name: string;
  opponent_name: string;
  team_score: number;
  opponent_score: number;
  possession: string;
  half: string;
  overtime_round: number;
  down: number;
  yards_to_go: number;
  line_of_scrimmage: number;
  first_down_target: number;
  completed: boolean;
  awaiting_ot_conversion: boolean;
  /** False for a team link while the team has no game to show. */
  has_game?: boolean;
  /** A touchdown is waiting for its try. */
  awaiting_try?: boolean;
  /** The latest entry's try, when the latest entry is a try. */
  last_try_attempt?: number | null;
  last_try_success?: boolean | null;
  last_try_overtime?: boolean | null;
  /** How much longer to show that try's result, in ms (0 once it's old). */
  last_try_remaining_ms?: number | null;
  /** A scheduled game the scorer has opened but not started. */
  pregame?: boolean;
}

export function ordinal(n: number): string {
  if (n === 1) return "1st";
  if (n === 2) return "2nd";
  if (n === 3) return "3rd";
  return "4th";
}

/**
 * The field is 50 yards, so a first-down target at the goal line is the end
 * zone rather than a yard line.
 */
export function firstDownTargetLabel(target: number): string {
  return target >= 50 ? "END" : String(target);
}

export function periodLabel(
  half: 1 | 2 | "OT",
  overtimeRound: number,
): string {
  if (half === "OT") return `OT ${overtimeRound}`;
  return half === 1 ? "1st Half" : "2nd Half";
}

/** "1-PT TRY: GOOD", "3-PT TRY: NO GOOD". */
export function tryResultLabel(t: TryResult): string {
  return `${t.overtime ? "OT " : ""}${t.attempt}-PT TRY: ${t.success ? "GOOD" : "NO GOOD"}`;
}

export function formatScorebug(input: ScorebugInput): ScorebugData {
  // Mirrors the in-app board: the down/field line is meaningless once the game
  // is over, between a touchdown and its try, right after a try, or while an
  // overtime conversion is pending.
  const pregame = !input.completed && Boolean(input.pregame);
  const showTry = !input.completed && !pregame && input.tryResult ? input.tryResult : null;
  const awaitingTry = !input.completed && !pregame && !showTry && Boolean(input.awaitingTry);
  const downIsLive =
    !input.completed && !pregame && !input.awaitingOvertimeConversion && !showTry && !awaitingTry;
  const downLabel = downIsLive
    ? `${ordinal(input.down)} & ${input.yardsToGo}`
    : null;
  const headline = input.completed
    ? "FINAL"
    : pregame
      ? "PREGAME"
      : showTry
      ? tryResultLabel(showTry)
      : awaitingTry
        ? "TOUCHDOWN"
        : (downLabel ?? "OT TRY");

  return {
    teamName: input.teamName,
    teamScore: input.teamScore,
    opponentName: input.opponentName,
    opponentScore: input.opponentScore,
    periodLabel: periodLabel(input.half, input.overtimeRound),
    // Never empty: an unpopulated headline would leave a hole in the bar.
    primaryLabel: headline,
    downLabel,
    // No colons: "1st: 33" read like a game clock (":33").
    fieldLabel: downIsLive
      ? `Ball on ${input.lineOfScrimmage} · ${
          firstDownTargetLabel(input.firstDownTarget) === "END"
            ? "Goal to go"
            : `1st down at ${input.firstDownTarget}`
        }`
      : null,
    // During the try the scoring team still has the ball.
    possession: downIsLive || awaitingTry ? input.possession : null,
    final: input.completed,
  };
}

/** Adapter: in-app game state (client-side, full blob in memory). */
export function scorebugFromGameState(
  state: GameState,
  teamName: string,
  opponentName: string,
  /** Show the latest try's result (film downloads do, for TRY_RESULT_MS). */
  opts: { showTryResult?: boolean } = {},
): ScorebugData {
  return formatScorebug({
    teamName,
    opponentName,
    teamScore: state.score.team,
    opponentScore: state.score.opponent,
    possession: state.possession,
    half: state.half,
    overtimeRound: state.overtimeRound,
    down: state.down,
    yardsToGo: state.yardsToGo,
    lineOfScrimmage: state.lineOfScrimmage,
    firstDownTarget: state.firstDownTarget,
    completed: state.completed,
    awaitingOvertimeConversion: state.awaitingOvertimeConversion ?? false,
    awaitingTry: awaitingPointAfter(state),
    tryResult: opts.showTryResult ? lastTryResult(state) : null,
  });
}

/** Adapter: flat RPC row (public overlay, no auth, narrow projection). */
export function scorebugFromOverlayRow(
  row: OverlayScoreboardRow,
  opts: { showTryResult?: boolean } = {},
): ScorebugData {
  // `half` arrives as text from JSONB: "1", "2", or "OT".
  const half: 1 | 2 | "OT" =
    row.half === "OT" ? "OT" : row.half === "2" ? 2 : 1;

  return formatScorebug({
    teamName: row.team_name,
    opponentName: row.opponent_name,
    teamScore: row.team_score,
    opponentScore: row.opponent_score,
    possession: row.possession === "opponent" ? "opponent" : "team",
    half,
    overtimeRound: row.overtime_round,
    down: row.down,
    yardsToGo: row.yards_to_go,
    lineOfScrimmage: row.line_of_scrimmage,
    firstDownTarget: row.first_down_target,
    completed: row.completed,
    awaitingOvertimeConversion: row.awaiting_ot_conversion,
    awaitingTry: Boolean(row.awaiting_try),
    pregame: Boolean(row.pregame),
    tryResult:
      opts.showTryResult && row.last_try_attempt
        ? {
            attempt: row.last_try_attempt,
            success: Boolean(row.last_try_success),
            overtime: Boolean(row.last_try_overtime),
          }
        : null,
  });
}

/** The overlay's scorebug, or null when a team link has no game to show. */
export function overlayScorebug(row: OverlayScoreboardRow): ScorebugData | null {
  return row.has_game === false ? null : scorebugFromOverlayRow(row);
}

/**
 * What the overlay shows for a row over the next few seconds: the try's
 * result (when one was just logged) until `tryMs` from now, then `after`.
 */
export interface OverlayFrames {
  tryResult: ScorebugData | null;
  tryMs: number;
  after: ScorebugData | null;
}

export function overlayFrames(row: OverlayScoreboardRow): OverlayFrames {
  const after = overlayScorebug(row);
  const tryMs = Math.max(0, Math.min(TRY_RESULT_MS, row.last_try_remaining_ms ?? 0));
  const tryResult =
    after && tryMs > 0 && row.last_try_attempt ? scorebugFromOverlayRow(row, { showTryResult: true }) : null;
  return { tryResult, tryMs: tryResult ? tryMs : 0, after };
}
