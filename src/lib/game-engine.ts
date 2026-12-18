// Pure game-engine functions for the flag-football tracker.
//
// All functions take a GameState and return a new GameState. No React, no
// Supabase, no side effects. The reducer in src/hooks/useGameReducer.ts is
// the only thing that calls into these.
//
// Business logic preserved from app.jsx (sticky first-down target,
// pass/run/defense stat tracking, penalty handling, interception flow) and
// from flag-football-tracker-v3.jsx (overtime conversion round tracking).

import { enforcedYards } from "./penalties";
import type {
  GameState,
  LoggedOutcome,
  MarkerType,
  Play,
  PlayData,
  PlayerStats,
  PointAfterData,
  PenaltyData,
  PlayPenalty,
  OTConversionData,
  Possession,
  RosterEntry,
  TryPoints,
} from "./types";

// ---------- Constants ----------

// WIAA field: 50 yards goal line to goal line, measured from the offense's
// own goal line. The two zones to gain sit 17 yards from each end zone (the
// offense's 17 and 33); the third "line" is the goal line itself.
export const FIELD_MIN = 0;
export const FIELD_MAX = 50;
/** WIAA onside play: an untimed down from the attempting team's 5 that must reach midfield. */
export const MIDFIELD = 25;
export const FIRST_DOWN_LINES = [17, 33, 50] as const;

/** Spot (yards from the goal line) each try is run from: 1pt 5, 2pt 10, 3pt 17. */
export const TRY_SPOT: Record<TryPoints, number> = { 1: 5, 2: 10, 3: 17 };

// ---------- Factory helpers ----------

export function makeEmptyPlayerStats(name: string, number: string): PlayerStats {
  return {
    name,
    number,
    offense: {
      passAttempts: 0,
      completions: 0,
      incompletions: 0,
      passingYards: 0,
      interceptions: 0,
      rushAttempts: 0,
      rushingYards: 0,
      receptions: 0,
      receivingYards: 0,
      touchdowns: 0,
    },
    defense: {
      flagPulls: 0,
      interceptions: 0,
      tacklesForLoss: 0,
      passDeflections: 0,
      sacks: 0,
      fumbleRecoveries: 0,
    },
  };
}

export function makeInitialGameState(
  roster: RosterEntry[],
  firstPossession: Possession = "team",
  teamName?: string,
  opponentName?: string,
): GameState {
  const playerStats: Record<string, PlayerStats> = {};
  roster.forEach((p) => {
    playerStats[p.id] = makeEmptyPlayerStats(p.name, p.number);
  });

  return {
    teamName,
    opponentName,
    roster,
    firstPossession,
    score: { team: 0, opponent: 0 },
    possession: firstPossession,
    half: 1,
    down: 1,
    yardsToGo: 12,
    lineOfScrimmage: 5,
    firstDownTarget: 17,
    plays: [],
    playerStats,
    stats: {
      offense: {
        passAttempts: 0,
        completions: 0,
        passingYards: 0,
        rushAttempts: 0,
        rushingYards: 0,
        firstDowns: 0,
        touchdowns: 0,
        totalPlays: 0,
        interceptions: 0,
      },
      defense: {
        flagPulls: 0,
        interceptions: 0,
        forcedPunts: 0,
        turnoversOnDowns: 0,
      },
    },
    isOvertime: false,
    overtimeRound: 0,
    overtimeFirstOffense: null,
    completed: false,
  };
}

// ---------- First-down logic (app.jsx — STICKY target) ----------

/**
 * Sticky variant from app.jsx. If currentTarget is set and the LOS hasn't
 * crossed it yet, keep returning the same target. This prevents the first-down
 * marker from moving backward on penalties or negative plays.
 */
export function calculateYardsToFirstDown(
  los: number,
  currentTarget: number | null | undefined,
): number {
  if (currentTarget && los < currentTarget) {
    return currentTarget - los;
  }
  if (los >= 50) return 0;
  if (los >= 33) return 50 - los;
  if (los >= 17) return 33 - los;
  return 17 - los;
}

export function getFirstDownTargetLine(
  los: number,
  currentTarget: number | null | undefined,
): number {
  if (currentTarget && los < currentTarget) {
    return currentTarget;
  }
  if (los >= 33) return 50;
  if (los >= 17) return 33;
  return 17;
}

// ---------- Utilities ----------

/**
 * ISO 8601 timestamp in the device's local time with its UTC offset, e.g.
 * "2026-11-21T19:04:32.120-08:00". Keeping the offset (rather than UTC) means
 * the scorer's wall-clock time survives even when exports are built on a
 * server in another time zone.
 */
export function localIsoTimestamp(date: Date = new Date()): string {
  const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, "0");
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `.${pad(date.getMilliseconds(), 3)}` +
    `${sign}${pad(Math.trunc(offsetMin / 60))}:${pad(offsetMin % 60)}`
  );
}

/** Recording metadata stamped on every play row. */
function recordMeta(g: GameState, snapAt?: string): Pick<Play, "recordedAt" | "half" | "snapAt"> {
  return { recordedAt: localIsoTimestamp(), half: g.half, ...(snapAt ? { snapAt } : {}) };
}

function clone<T>(state: T): T {
  // structuredClone is available in Node 18+ / all modern browsers.
  return structuredClone(state);
}

function flipPossession(p: Possession): Possession {
  return p === "team" ? "opponent" : "team";
}

// ---------- Plays ----------

/** True for a pass that ended in a coverage sack (or the legacy coverage_sack type). */
export function isCoverageSack(p: Pick<Play, "playType" | "sack" | "sackType">): boolean {
  return p.playType === "coverage_sack" || (p.playType === "pass" && Boolean(p.sack) && p.sackType === "coverage");
}

/** True for a pass where the passer's flag was pulled before the throw. */
export function isPlayerSack(p: Pick<Play, "playType" | "sack" | "sackType">): boolean {
  return p.playType === "pass" && Boolean(p.sack) && p.sackType !== "coverage";
}

/** Clears outcome flags that can't go together, so the log stays consistent. */
function normalizePlayData(input: PlayData): PlayData {
  const d: PlayData = { ...input };
  if (d.playType === "coverage_sack") {
    d.playType = "pass";
    d.sack = true;
    d.sackType = "coverage";
  }
  if (d.playType !== "pass") {
    delete d.sack;
    delete d.sackType;
    delete d.complete;
    d.passer = null;
    d.receiver = null;
    d.passDeflection = false;
  }
  if (d.playType !== "run") d.rusher = null;
  if (d.playType === "run") d.interception = false;
  if (d.playType === "punt") {
    d.isPunt = true;
    d.yards = 0;
    delete d.fumble;
  }
  if (d.playType === "pass" && d.sack) {
    d.sackType = d.sackType ?? "player";
    d.complete = false;
    d.receiver = null;
    d.touchdown = false;
    d.interception = false;
    d.passDeflection = false;
    delete d.fumble;
    if (d.sackType === "coverage") {
      // 7-second count: ball back to the previous spot, down counts.
      d.yards = 0;
      d.firstDown = false;
      d.flagPull = false;
      d.defender = null;
    }
  } else {
    delete d.sack;
    delete d.sackType;
  }
  // A deflected pass falls incomplete.
  if (d.playType === "pass" && !d.sack && d.passDeflection) {
    d.complete = false;
    d.receiver = null;
  }
  // An incomplete pass is dead when it lands; there's nothing to fumble, and
  // no flag to pull (sacks are handled above).
  if (d.playType === "pass" && !d.complete) {
    delete d.fumble;
    if (!d.sack) d.flagPull = false;
  }
  if (d.interception) {
    delete d.fumble;
    // A picked-off pass is incomplete: no completion, catch or yards for the offense.
    if (d.playType === "pass") {
      d.complete = false;
      d.receiver = null;
    }
  }
  // A return spot only means something on a lost fumble here (interceptions
  // record theirs in handleInterceptionDetails).
  if (d.fumble !== "lost") {
    delete d.returnSpot;
    delete d.fumbleReturnTD;
  }
  // A touchdown return has no takeover spot: the try comes next.
  if (d.fumbleReturnTD) delete d.returnSpot;
  else delete d.fumbleReturnTD;
  if (d.fumble === "lost") {
    d.touchdown = false;
    d.firstDown = false;
    d.safety = false;
  }
  if (!d.fumble) delete d.fumble;
  // A shared flag pull needs two different defenders.
  if (!d.flagPull || !d.defender || !d.defender2 || d.defender2 === d.defender) delete d.defender2;
  return d;
}

/**
 * Who gets credit for a flag pull (and the sack or tackle for loss with it),
 * and how much: 1 for a lone defender, half each when two share it.
 */
export function flagPullCredits(p: Pick<Play, "defender" | "defender2">): [string, number][] {
  if (!p.defender) return [];
  if (p.defender2 && p.defender2 !== p.defender) return [[p.defender, 0.5], [p.defender2, 0.5]];
  return [[p.defender, 1]];
}

/**
 * Player and team stats (and the touchdown score) for a play, as logged.
 * Field position is left to the caller.
 */
function creditPlay(g: GameState, playData: PlayData): void {
  const coverageSack = isCoverageSack(playData);
  const playerSack = isPlayerSack(playData);
  if (playData.possession === "team") {
    if (playData.playType === "pass" && (coverageSack || playerSack)) {
      g.stats.offense.totalPlays++;
    } else if (playData.playType === "pass") {
      g.stats.offense.passAttempts++;
      g.stats.offense.totalPlays++;
      if (playData.complete) {
        g.stats.offense.completions++;
        g.stats.offense.passingYards += playData.yards;
      }
      if (playData.passer && g.playerStats[playData.passer]) {
        const p = g.playerStats[playData.passer];
        p.offense.passAttempts++;
        if (playData.complete) {
          p.offense.completions++;
          p.offense.passingYards += playData.yards;
        } else {
          p.offense.incompletions++;
        }
        if (playData.interception) p.offense.interceptions++;
        if (playData.touchdown) p.offense.touchdowns++;
      }
      if (playData.complete && playData.receiver && g.playerStats[playData.receiver]) {
        const r = g.playerStats[playData.receiver];
        r.offense.receptions++;
        r.offense.receivingYards += playData.yards;
        if (playData.touchdown) r.offense.touchdowns++;
      }
    } else if (playData.playType === "run") {
      g.stats.offense.rushAttempts++;
      g.stats.offense.rushingYards += playData.yards;
      g.stats.offense.totalPlays++;
      if (playData.rusher && g.playerStats[playData.rusher]) {
        const r = g.playerStats[playData.rusher];
        r.offense.rushAttempts++;
        r.offense.rushingYards += playData.yards;
        if (playData.touchdown) r.offense.touchdowns++;
      }
    }
    if (playData.firstDown) g.stats.offense.firstDowns++;
    if (playData.touchdown) {
      g.stats.offense.touchdowns++;
      g.score.team += 6;
    }
    if (playData.interception) g.stats.offense.interceptions++;
  } else {
    // Opponent has possession — we track our defense.
    if (playData.touchdown) g.score.opponent += 6;

    if (playData.flagPull && playData.defender && g.playerStats[playData.defender]) {
      g.stats.defense.flagPulls++;
      for (const [id, share] of flagPullCredits(playData)) {
        const d = g.playerStats[id]?.defense;
        if (!d) continue;
        d.flagPulls += share;
        if (playData.yards < 0) d.tacklesForLoss += share;
      }
    }
    if (playData.interception && playData.defender && g.playerStats[playData.defender]) {
      g.playerStats[playData.defender].defense.interceptions++;
      g.stats.defense.interceptions++;
    }
    if (playData.passDeflection && playData.defender && g.playerStats[playData.defender]) {
      g.playerStats[playData.defender].defense.passDeflections++;
    }
  }
}

/**
 * Record a regular play (pass, run, or punt). Mirrors addPlay in app.jsx,
 * including the sticky first-down target behavior on negative yardage.
 *
 * Sacks are an outcome of a pass: a player sack (flag pulled before the
 * throw, ball spotted at the yards given) or a coverage sack (7-second count,
 * ball back to the previous spot). Neither counts as a pass attempt.
 * A fumble is dead at the spot, or "lost" when the defense catches it before
 * it touches the ground and takes over there.
 */
export function addPlay(state: GameState, input: PlayData): GameState {
  const g = clone(state);
  const playData = normalizePlayData(input);
  // A touchdown logged without yards covers the distance to the end zone.
  const yardsAuto = Boolean(playData.touchdown && !playData.sack && playData.yards === 0);
  if (yardsAuto) playData.yards = Math.max(0, FIELD_MAX - g.lineOfScrimmage);
  if (playData.playPenalty) {
    if (playData.playType === "punt") delete playData.playPenalty;
    else {
      const { logged: _logged, ...pen } = playData.playPenalty;
      void _logged;
      playData.playPenalty = pen;
      if (pen.result !== "declined") return addPenalizedPlay(g, playData, pen, yardsAuto, input.snapAt);
    }
  }
  // Snapshot before mutating so the play row records pre-play state.
  const stateBeforePlay = {
    down: g.down,
    yardsToGo: g.yardsToGo,
    lineOfScrimmage: g.lineOfScrimmage,
    firstDownTarget: g.firstDownTarget,
  };

  const play: Play = {
    id: Date.now(),
    ...playData,
    ...stateBeforePlay,
    ...recordMeta(g, input.snapAt),
    ...(yardsAuto ? { yardsAuto: true } : {}),
  };
  g.plays.push(play);

  creditPlay(g, playData);

  // --- Special outcomes ---
  if (playData.safety) {
    if (playData.possession === "team") g.score.opponent += 2;
    else g.score.team += 2;
    // The team that scored the safety snaps from its own 5 (WIAA 8-4-5).
    g.possession = flipPossession(playData.possession);
    g.down = 1;
    g.lineOfScrimmage = 5;
    g.yardsToGo = 12;
    g.firstDownTarget = 17;
    return g;
  }

  if (playData.touchdown) {
    // A rushing or passing touchdown reaches the line to gain, so it's a
    // first down too (as the scoring screen used to mark it).
    if (!playData.firstDown) {
      play.firstDown = true;
      play.firstDownAuto = true;
      if (playData.possession === "team") g.stats.offense.firstDowns++;
    }
    // Field state stays put; UI will switch to "point after" mode.
    return g;
  }

  if (playData.interception) {
    g.awaitingInterceptionInfo = true;
    g.interceptionTeam = flipPossession(playData.possession);
    return g;
  }

  if (playData.fumble === "lost" && playData.fumbleReturnTD) {
    // Returned for a touchdown: six for the recovering team, which keeps the
    // ball for its try (like a pick-six).
    g.possession = flipPossession(g.possession);
    if (g.possession === "team") g.score.team += 6;
    else g.score.opponent += 6;
    return g;
  }

  if (playData.fumble === "lost") {
    // The defense takes over where the ball was fumbled, or where its return
    // ended (returnSpot). Field positions are measured from each offense's
    // own goal line, so flip the spot.
    const spot = Math.max(FIELD_MIN, Math.min(FIELD_MAX, g.lineOfScrimmage + playData.yards));
    const takeover = playData.returnSpot ?? FIELD_MAX - spot;
    g.possession = flipPossession(g.possession);
    g.down = 1;
    g.lineOfScrimmage = Math.max(FIELD_MIN, Math.min(FIELD_MAX - 1, takeover));
    g.firstDownTarget = getFirstDownTargetLine(g.lineOfScrimmage, null);
    g.yardsToGo = calculateYardsToFirstDown(g.lineOfScrimmage, g.firstDownTarget);
    return g;
  }

  if (playData.isPunt || playData.playType === "punt") {
    if (g.possession !== "team") {
      g.stats.defense.forcedPunts = (g.stats.defense.forcedPunts || 0) + 1;
    }
    g.possession = flipPossession(g.possession);
    g.down = 1;
    g.lineOfScrimmage = 5;
    g.yardsToGo = 12;
    g.firstDownTarget = 17;
    return g;
  }

  // --- Normal field progression ---
  const newLOS = Math.max(FIELD_MIN, Math.min(FIELD_MAX, g.lineOfScrimmage + playData.yards));
  g.lineOfScrimmage = newLOS;

  const currentTarget = g.firstDownTarget || getFirstDownTargetLine(newLOS, null);
  const crossedTarget = newLOS >= currentTarget;

  if (crossedTarget || playData.firstDown) {
    g.down = 1;
    g.firstDownTarget = getFirstDownTargetLine(newLOS, null);
    g.yardsToGo = calculateYardsToFirstDown(newLOS, g.firstDownTarget);
    // Only our offense's first downs are team stats.
    if (!playData.firstDown && playData.possession === "team") g.stats.offense.firstDowns++;
    // Record that a first down was earned so the log and stats agree, and
    // whether the yardage earned it (recalculated on replay) or the scorer
    // called it.
    play.firstDown = true;
    if (crossedTarget && !playData.firstDown) play.firstDownAuto = true;
    else delete play.firstDownAuto;
  } else {
    g.down++;
    if (g.down > 4) {
      // Turnover on downs: the other team takes over where the ball is,
      // measured from their own goal line.
      const wasScoringTeam = g.possession === "team";
      g.possession = flipPossession(g.possession);
      g.down = 1;
      g.lineOfScrimmage = Math.max(FIELD_MIN, Math.min(FIELD_MAX, FIELD_MAX - newLOS));
      g.firstDownTarget = getFirstDownTargetLine(g.lineOfScrimmage, null);
      g.yardsToGo = calculateYardsToFirstDown(g.lineOfScrimmage, g.firstDownTarget);
      if (!wasScoringTeam) {
        g.stats.defense.turnoversOnDowns = (g.stats.defense.turnoversOnDowns || 0) + 1;
      }
    } else {
      g.firstDownTarget = currentTarget;
      g.yardsToGo = calculateYardsToFirstDown(newLOS, currentTarget);
    }
  }

  return g;
}

// ---------- Fouls during a play ----------

/**
 * The ball, down and line to gain after an accepted penalty is walked off
 * to `newLOS` (WIAA 5-2-2): the down is replayed unless the penalty gives a
 * first down or a loss of down, or the ball reached the line to gain. A loss
 * of down after 4th down turns the ball over there.
 */
function settleAfterPenalty(
  g: GameState,
  newLOS: number,
  { automaticFirstDown, lossOfDown }: { automaticFirstDown?: boolean; lossOfDown?: boolean },
): void {
  g.lineOfScrimmage = newLOS;
  const target = g.firstDownTarget || getFirstDownTargetLine(newLOS, null);
  if (automaticFirstDown || newLOS >= target) {
    g.down = 1;
    g.firstDownTarget = getFirstDownTargetLine(newLOS, null);
    g.yardsToGo = calculateYardsToFirstDown(newLOS, g.firstDownTarget);
    return;
  }
  if (lossOfDown) g.down++;
  if (g.down > 4) {
    if (g.possession !== "team") g.stats.defense.turnoversOnDowns = (g.stats.defense.turnoversOnDowns || 0) + 1;
    g.possession = flipPossession(g.possession);
    g.down = 1;
    g.lineOfScrimmage = Math.max(FIELD_MIN, Math.min(FIELD_MAX, FIELD_MAX - newLOS));
    g.firstDownTarget = getFirstDownTargetLine(g.lineOfScrimmage, null);
    g.yardsToGo = calculateYardsToFirstDown(g.lineOfScrimmage, g.firstDownTarget);
    return;
  }
  g.firstDownTarget = target;
  g.yardsToGo = calculateYardsToFirstDown(newLOS, target);
}

/** Where the ball ends up after walking off a penalty from `from`, with half the distance to the goal. */
export function walkOffPenalty(from: number, onOffense: boolean, yards: number): number {
  const { yards: y } = enforcedYards(Math.max(0, yards), onOffense ? "offense" : "defense", from);
  return Math.max(FIELD_MIN, Math.min(FIELD_MAX, from + (onOffense ? -y : y)));
}

/** True when the play ends with the offense holding the ball in the field of play. */
function endsInPlay(d: PlayData): boolean {
  return !d.touchdown && !d.interception && d.fumble !== "lost" && !d.safety;
}

/**
 * A play with an accepted or offsetting foul. Offsetting fouls and fouls
 * walked off from the previous spot wipe the play out: no stats, and the
 * down is replayed after the penalty. A spot foul counts the play up to the
 * foul (a score or turnover after it doesn't count). A foul walked off from
 * the end of the run counts the whole play first.
 */
function addPenalizedPlay(
  g: GameState,
  playData: PlayData,
  pen: PlayPenalty,
  yardsAuto: boolean,
  snapAt: string | undefined,
): GameState {
  const before = {
    down: g.down,
    yardsToGo: g.yardsToGo,
    lineOfScrimmage: g.lineOfScrimmage,
    firstDownTarget: g.firstDownTarget,
  };
  const logged: LoggedOutcome = {
    yards: playData.yards,
    ...(yardsAuto ? { yardsAuto: true } : {}),
    ...(playData.touchdown ? { touchdown: true } : {}),
    ...(playData.interception ? { interception: true } : {}),
    ...(playData.fumble ? { fumble: playData.fumble } : {}),
    ...(playData.fumbleReturnTD ? { fumbleReturnTD: true } : {}),
    ...(playData.returnSpot != null ? { returnSpot: playData.returnSpot } : {}),
    ...(playData.safety ? { safety: true } : {}),
    ...(playData.firstDown ? { firstDown: true } : {}),
  };
  // What counted: nothing after the foul.
  const counted: PlayData = { ...playData, touchdown: false, interception: false, safety: false, firstDown: false };
  delete counted.fumble;
  delete counted.fumbleReturnTD;
  delete counted.returnSpot;

  const enforcement = pen.result === "offsetting" ? "previous_spot" : pen.enforcement;
  if (enforcement === "end_of_run" && !endsInPlay(playData)) {
    // Nothing to add on to: the play stands, and the foul is noted with it.
    const declined = addPlay(g, { ...playData, playPenalty: { ...pen, result: "declined" } });
    const row = declined.plays[declined.plays.length - 1];
    row.playPenalty = pen;
    return declined;
  }

  let from: number;
  if (enforcement === "previous_spot") {
    counted.yards = 0;
    from = before.lineOfScrimmage;
  } else {
    const end = Math.max(FIELD_MIN, Math.min(FIELD_MAX - 1, before.lineOfScrimmage + playData.yards));
    from = enforcement === "spot" ? Math.max(FIELD_MIN, Math.min(FIELD_MAX - 1, pen.spot ?? end)) : end;
    counted.yards = from - before.lineOfScrimmage;
    creditPlay(g, counted);
  }

  g.plays.push({
    id: Date.now(),
    ...counted,
    ...before,
    ...recordMeta(g, snapAt),
    playPenalty: { ...pen, logged },
  });

  if (pen.result === "offsetting") return g;
  settleAfterPenalty(g, walkOffPenalty(from, pen.onOffense, pen.yards), pen);
  return g;
}

/**
 * Point after touchdown. WIAA: the 1pt is automatic; the 2pt (from the 10)
 * and 3pt (from the 17) tries can fail.
 * After the point after, possession switches and ball returns to the 5.
 */
export function recordPointAfter(state: GameState, data: PointAfterData): GameState {
  const g = clone(state);
  const success = data.type === 1 ? true : data.success;
  if (success) {
    if (g.possession === "team") g.score.team += data.type;
    else g.score.opponent += data.type;
  }

  g.plays.push({
    ...recordMeta(g, data.snapAt),
    id: Date.now(),
    playType: "point_after",
    possession: g.possession,
    yards: 0,
    isPointAfter: true,
    attempt: data.type,
    success,
    points: success ? data.type : 0,
    passer: data.playType === "pass" ? data.passer ?? null : null,
    receiver: data.playType === "pass" && success ? data.receiver ?? null : null,
    rusher: data.playType === "run" ? data.rusher ?? null : null,
    down: 0,
    yardsToGo: 0,
    lineOfScrimmage: TRY_SPOT[data.type],
  });

  // Possession switches after PAT.
  g.possession = flipPossession(g.possession);
  g.down = 1;
  g.lineOfScrimmage = 5;
  g.yardsToGo = 12;
  g.firstDownTarget = 17;
  return g;
}

/**
 * Penalty. Preserves the sticky first-down target — recalculating it on a
 * penalty was the bug in v3 that app.jsx fixed.
 */
export function recordPenalty(state: GameState, data: PenaltyData): GameState {
  const g = clone(state);
  // Offense at the time of the foul (a loss of down on 4th can flip it below).
  const offense = g.possession;
  const penaltyAmount = data.onOffense ? -data.yards : data.yards;
  const newLOS = Math.max(FIELD_MIN, Math.min(FIELD_MAX, g.lineOfScrimmage + penaltyAmount));
  settleAfterPenalty(g, newLOS, data);

  g.plays.push({
    ...recordMeta(g, data.snapAt),
    id: Date.now(),
    playType: "penalty",
    possession: offense,
    yards: penaltyAmount,
    onOffense: data.onOffense,
    lossOfDown: data.lossOfDown,
    ...(data.automaticFirstDown ? { automaticFirstDown: true } : {}),
    ...(data.penaltyCode ? { penaltyCode: data.penaltyCode } : {}),
    ...(data.penaltyName ? { penaltyName: data.penaltyName } : {}),
    ...(data.timing ? { penaltyTiming: data.timing } : {}),
    down: g.down,
    yardsToGo: g.yardsToGo,
    lineOfScrimmage: g.lineOfScrimmage,
    firstDownTarget: g.firstDownTarget,
  });

  return g;
}

/** Resolve a pending interception: either TD on the return, or set field position. */
export function handleInterceptionDetails(
  state: GameState,
  isTD: boolean,
  fieldPos: number,
): GameState {
  const g = clone(state);
  delete g.awaitingInterceptionInfo;
  const intTeam = g.interceptionTeam ?? flipPossession(g.possession);
  g.possession = intTeam;
  delete g.interceptionTeam;

  const intPlay = g.plays[g.plays.length - 1];
  if (isTD) {
    if (g.possession === "team") g.score.team += 6;
    else g.score.opponent += 6;
    if (intPlay?.interception) intPlay.interceptionReturnTD = true;
    // Keep possession — UI will prompt for point after.
  } else {
    if (intPlay?.interception) intPlay.returnSpot = fieldPos;
    g.down = 1;
    g.lineOfScrimmage = Math.max(FIELD_MIN, Math.min(FIELD_MAX, fieldPos));
    g.firstDownTarget = getFirstDownTargetLine(g.lineOfScrimmage, null);
    g.yardsToGo = calculateYardsToFirstDown(g.lineOfScrimmage, g.firstDownTarget);
  }
  return g;
}

/**
 * WIAA onside play: offered right after the try in the 2nd half (the final two
 * minutes, which the scorer judges) to the team that just scored, if it's
 * trailing or tied. Not after a safety (no try follows one).
 */
export function onsideAvailable(state: GameState): boolean {
  if (state.half !== 2 || state.isOvertime || state.completed) return false;
  if (state.awaitingOvertimeSetup || state.awaitingInterceptionInfo) return false;
  const last = state.plays[state.plays.length - 1];
  if (!last || last.playType !== "point_after" || last.isOvertimeConversion) return false;
  const scorer = last.possession;
  if (!scorer) return false;
  const other = flipPossession(scorer);
  return state.score[scorer] <= state.score[other];
}

export type OnsideOutcome =
  | { result: "succeeded"; spot: number; touchdown?: boolean }
  | { result: "failed" }
  | { result: "intercepted" };

/**
 * Record an onside play's result (WIAA: an untimed, one-play 4th down from the
 * attempting team's 5 that must reach midfield).
 * - Succeeded: the scorer keeps the ball where it was downed (midfield or
 *   beyond), 1st down with a new line to gain; or it's a touchdown and the try
 *   comes next.
 * - Failed: the other team's ball at midfield, 1st down.
 * - Intercepted: the other team's ball where the pick is downed (or a pick-six),
 *   resolved through the usual interception details.
 */
export function recordOnside(state: GameState, scorer: Possession, outcome: OnsideOutcome): GameState {
  const g = clone(state);
  const other = flipPossession(scorer);
  if (outcome.result === "succeeded" && outcome.touchdown) {
    g.possession = scorer;
    g.score[scorer] += 6;
    pushMarker(g, "onside", scorer, { success: true, touchdown: true });
    return g;
  }
  if (outcome.result === "intercepted") {
    g.possession = scorer;
    g.awaitingInterceptionInfo = true;
    g.interceptionTeam = other;
    pushMarker(g, "onside", scorer, { success: false, interception: true });
    return g;
  }
  const succeeded = outcome.result === "succeeded";
  const spot = succeeded ? Math.max(MIDFIELD, Math.min(FIELD_MAX - 1, Math.round(outcome.spot))) : MIDFIELD;
  g.possession = succeeded ? scorer : other;
  g.down = 1;
  g.lineOfScrimmage = spot;
  g.firstDownTarget = getFirstDownTargetLine(spot, null);
  g.yardsToGo = calculateYardsToFirstDown(spot, g.firstDownTarget);
  pushMarker(g, "onside", scorer, { success: succeeded, ...(succeeded ? { onsideSpot: spot } : {}) });
  return g;
}

/** The outcome an onside log entry records. */
export function onsideOutcomeOf(e: Pick<Play, "success" | "touchdown" | "interception" | "onsideSpot">): OnsideOutcome {
  if (e.interception) return { result: "intercepted" };
  if (e.success) return { result: "succeeded", spot: e.onsideSpot ?? MIDFIELD, touchdown: Boolean(e.touchdown) };
  return { result: "failed" };
}

/** End the first half. nextPossession receives the ball in the 2nd half. */
export function endHalf(state: GameState, nextPossession: Possession): GameState {
  const g = clone(state);
  if (g.half === 1) {
    pushMarker(g, "half_end", nextPossession);
    g.half = 2;
    g.possession = nextPossession;
    g.down = 1;
    g.lineOfScrimmage = 5;
    g.yardsToGo = 12;
    g.firstDownTarget = 17;
  }
  return g;
}

/** Who had the ball at the start of the game (older games: the first snap's offense). */
export function openingPossession(state: GameState): Possession {
  return state.firstPossession ?? state.plays.find((e) => !isMarker(e) && e.possession)?.possession ?? state.possession;
}

/** Who gets the ball to start the 2nd half by default: whoever didn't start the game with it. */
export function secondHalfReceiver(state: GameState): Possession {
  return openingPossession(state) === "team" ? "opponent" : "team";
}

/** Triggered when a tied game ends regulation. */
export function startOvertime(state: GameState, firstOffense: Possession): GameState {
  const g = clone(state);
  delete g.awaitingOvertimeSetup;
  g.isOvertime = true;
  g.half = "OT";
  g.overtimeRound = 1;
  g.overtimeFirstOffense = firstOffense;
  g.possession = firstOffense;
  g.awaitingOvertimeConversion = true;
  pushMarker(g, "overtime_start", firstOffense);
  return g;
}

/**
 * WIAA-style overtime conversion: each attempt is one of 1pt (pass only) from
 * the 5, 2pt from the 10, or 3pt from the 17.
 * Same team starts on offense each round. Both teams must attempt per round.
 * Game ends as soon as one team is ahead after both have attempted.
 *
 * This is v3's handleOvertimeConversion, which correctly tracks rounds via the
 * play history rather than a brittle "second possession" flag.
 */
export function handleOvertimeConversion(
  state: GameState,
  data: OTConversionData,
): GameState {
  const g = clone(state);

  if (data.success) {
    if (g.possession === "team") g.score.team += data.type;
    else g.score.opponent += data.type;
  }

  g.plays.push({
    ...recordMeta(g, data.snapAt),
    id: Date.now(),
    playType: "point_after",
    possession: g.possession,
    yards: 0,
    isOvertimeConversion: true,
    overtimeRound: g.overtimeRound,
    attempt: data.type,
    success: data.success,
    points: data.success ? data.type : 0,
    down: 0,
    yardsToGo: 0,
    lineOfScrimmage: TRY_SPOT[data.type],
  });

  // After the play is recorded, check whether both teams have attempted in
  // the current OT round.
  const roundPlays = g.plays.filter(
    (p) => p.isOvertimeConversion && p.overtimeRound === g.overtimeRound,
  );
  const teamDone = roundPlays.some((p) => p.possession === "team");
  const oppDone = roundPlays.some((p) => p.possession === "opponent");

  if (teamDone && oppDone) {
    if (g.score.team !== g.score.opponent) {
      // Game over.
      delete g.awaitingOvertimeConversion;
      g.completed = true;
      g.result = g.score.team > g.score.opponent ? "win" : "loss";
    } else {
      // Tied — new round, same team starts on offense.
      g.overtimeRound++;
      g.possession = g.overtimeFirstOffense ?? "team";
      g.awaitingOvertimeConversion = true;
    }
  } else {
    // Switch to the other team for their attempt.
    g.possession = flipPossession(g.possession);
    g.awaitingOvertimeConversion = true;
  }

  return g;
}

/** Manual score adjustment in settings. */
export function adjustScore(
  state: GameState,
  team: Possession,
  amount: number,
): GameState {
  const g = clone(state);
  if (team === "team") g.score.team = Math.max(0, g.score.team + amount);
  else g.score.opponent = Math.max(0, g.score.opponent + amount);
  pushMarker(g, "score_adjustment", team, { points: amount });
  return g;
}

export interface SpotData {
  possession: Possession;
  down: number;
  lineOfScrimmage: number;
  /** Defaults to the next line to gain past the ball. */
  firstDownTarget?: number;
}

/**
 * Manual change of the ball, down and spot (the scorer fixing the field
 * state mid-game). Logged, so undo and play-by-play edits replay it.
 */
export function setSpot(state: GameState, spot: SpotData): GameState {
  const g = clone(state);
  const los = Math.max(FIELD_MIN, Math.min(FIELD_MAX - 1, Math.round(spot.lineOfScrimmage)));
  const target =
    spot.firstDownTarget && spot.firstDownTarget > los
      ? Math.min(FIELD_MAX, spot.firstDownTarget)
      : getFirstDownTargetLine(los, null);
  g.possession = spot.possession;
  g.down = Math.max(1, Math.min(4, Math.round(spot.down)));
  g.lineOfScrimmage = los;
  g.firstDownTarget = target;
  g.yardsToGo = target - los;
  delete g.awaitingInterceptionInfo;
  delete g.interceptionTeam;
  pushMarker(g, "spot_adjustment", g.possession);
  return g;
}

/**
 * Undo the last log entry (play, penalty, try, end of half, score change) by
 * rebuilding the game from the rest of the log.
 */
export function undoLastPlay(state: GameState): GameState {
  if (!state.plays.length) return clone(state);
  return rebuildGame(state, state.plays.slice(0, -1), { keepStatus: false });
}

/**
 * Mark a game as completed and stamp its result, based on the current score.
 */
export function markGameCompleted(state: GameState): GameState {
  const g = clone(state);
  g.completed = true;
  if (g.score.team > g.score.opponent) g.result = "win";
  else if (g.score.team < g.score.opponent) g.result = "loss";
  else g.result = "tie";
  return g;
}

/**
 * Reopen a completed game so its plays can be corrected (undo, add plays).
 * Ending it again recomputes the result.
 */
export function reopenGame(state: GameState): GameState {
  const g = clone(state);
  g.completed = false;
  delete g.result;
  return g;
}

/**
 * Detect "regulation ended tied" — UI calls this when the user taps End Game
 * after the 2nd half. Returns a state that flags the OT setup dialog.
 */
export function triggerOvertimeSetup(state: GameState): GameState {
  const g = clone(state);
  g.awaitingOvertimeSetup = true;
  return g;
}

// ---------- Log markers ----------

const MARKER_TYPES = new Set<Play["playType"]>(["half_end", "overtime_start", "score_adjustment", "spot_adjustment", "onside"]);

/** End of half, start of overtime, a score change or a spot change: not a snap or a try. */
export function isMarker(p: Pick<Play, "playType">): boolean {
  return MARKER_TYPES.has(p.playType);
}

function pushMarker(
  g: GameState,
  type: MarkerType,
  possession: Possession,
  extra: Partial<Play> = {},
): void {
  g.plays.push({
    ...recordMeta(g),
    id: Date.now(),
    playType: type,
    possession,
    yards: 0,
    down: g.down,
    yardsToGo: g.yardsToGo,
    lineOfScrimmage: g.lineOfScrimmage,
    firstDownTarget: g.firstDownTarget,
    ...extra,
  });
}

/**
 * The entry that decides whether a try is due: the last one that isn't a
 * score change (a score change right after a TD shouldn't skip the try).
 */
export function lastScoringCheckEntry(plays: Play[]): Play | undefined {
  for (let i = plays.length - 1; i >= 0; i--) {
    if (plays[i].playType !== "score_adjustment") return plays[i];
  }
  return undefined;
}

/**
 * A touchdown was just scored and its try (point after) hasn't been logged.
 * Overtime has no point after: OT possessions are conversions only.
 * Mirrored in SQL by rr_get_overlay_scoreboard; keep the two in step.
 */
export function awaitingPointAfter(
  state: Pick<GameState, "plays" | "completed" | "isOvertime">,
): boolean {
  if (state.completed || state.isOvertime) return false;
  const last = lastScoringCheckEntry(state.plays);
  return Boolean(
    last &&
      // An onside play is logged as a marker but can end in a touchdown.
      (!isMarker(last) || last.playType === "onside") &&
      (last.touchdown || last.interceptionReturnTD || last.fumbleReturnTD) &&
      !last.isPointAfter &&
      !last.isOvertimeConversion,
  );
}

export interface TryResult {
  /** 1, 2 or 3 points. */
  attempt: number;
  success: boolean;
  overtime: boolean;
}

/** The try (point after or OT conversion) when it's the latest entry, else null. */
export function lastTryResult(state: Pick<GameState, "plays">): TryResult | null {
  const last = lastScoringCheckEntry(state.plays);
  if (!last || last.playType !== "point_after") return null;
  return {
    attempt: last.attempt ?? 1,
    success: Boolean(last.success),
    overtime: Boolean(last.isOvertimeConversion),
  };
}

// ---------- Rebuilding from the log ----------

/**
 * The entry as the scorer logged it, before a penalty on it changed its
 * yards and result. Its playPenalty stays, without the saved outcome.
 */
export function withLoggedOutcome(entry: Play): Play {
  const pen = entry.playPenalty;
  if (!pen?.logged) return entry;
  const { logged, ...rest } = pen;
  const e: Play = { ...entry, playPenalty: rest };
  for (const k of ["yardsAuto", "touchdown", "interception", "interceptionReturnTD", "fumble", "fumbleReturnTD", "returnSpot", "safety", "firstDown", "firstDownAuto"] as const) {
    delete e[k];
  }
  return { ...e, ...logged };
}

function playDataFrom(entry: Play, possession: Possession): PlayData {
  // A penalized play is replayed from what the scorer logged.
  const e = withLoggedOutcome(entry);
  return {
    possession,
    playType: e.playType as PlayData["playType"],
    // Calculated touchdown yards are worked out again from the replayed spot.
    yards: e.yardsAuto ? 0 : (e.yards ?? 0),
    complete: e.complete,
    firstDown: calledFirstDown(e),
    touchdown: e.touchdown,
    interception: e.interception,
    flagPull: e.flagPull,
    safety: e.safety,
    passDeflection: e.passDeflection,
    sack: e.sack,
    sackType: e.sackType,
    fumble: e.fumble,
    isPunt: e.isPunt,
    passer: e.passer ?? null,
    receiver: e.receiver ?? null,
    rusher: e.rusher ?? null,
    defender: e.defender ?? null,
    defender2: e.defender2 ?? null,
    ...(e.fumble === "lost" && e.returnSpot != null ? { returnSpot: e.returnSpot } : {}),
    ...(e.fumble === "lost" && e.fumbleReturnTD ? { fumbleReturnTD: true } : {}),
    ...(e.playPenalty ? { playPenalty: e.playPenalty } : {}),
  };
}

/**
 * A first down the scorer called, which replays keep. One the yardage reached
 * is left to the engine, so edits earlier in the game can add or remove it.
 * Older entries didn't mark which was which: if the play's yards reached the
 * line to gain it had when it was logged, the yardage earned it.
 */
function calledFirstDown(e: Play): boolean {
  if (!e.firstDown || e.firstDownAuto) return false;
  return !(e.yardsToGo > 0 && (e.yards ?? 0) >= e.yardsToGo);
}

function isSnap(e: Play): boolean {
  return e.playType === "pass" || e.playType === "run" || e.playType === "punt" || e.playType === "coverage_sack";
}

/** Keeps the original entry's id and time on whatever the engine just logged. */
function keepIdentity(g: GameState, e: Play): void {
  const i = g.plays.length - 1;
  if (i < 0) return;
  g.plays[i] = { ...g.plays[i], id: e.id, recordedAt: e.recordedAt, snapAt: e.snapAt, timedFromFilm: e.timedFromFilm };
  if (!e.recordedAt) delete g.plays[i].recordedAt;
  if (!e.snapAt) delete g.plays[i].snapAt;
  if (!e.timedFromFilm) delete g.plays[i].timedFromFilm;
}

/**
 * For markers inferred while rebuilding an older game: no recorded time, and
 * an id derived from the entry that follows, so every rebuild gives the same
 * ids (the change log matches entries by id).
 */
function inferredMarker(g: GameState, nextId: number, offset: number): GameState {
  const last = g.plays[g.plays.length - 1];
  if (last) {
    delete last.recordedAt;
    last.id = nextId - offset;
  }
  return g;
}

function applyEntry(g: GameState, e: Play, next: Play | undefined, original: GameState): GameState {
  let s = g;

  // Older games didn't log the end of the half or the start of overtime:
  // infer them from the period each entry was recorded in.
  if (!isMarker(e) && e.half === 2 && s.half === 1) {
    s = inferredMarker(endHalf(s, e.possession ?? s.possession), e.id, 1);
  }
  if (e.isOvertimeConversion && !s.isOvertime) {
    s = inferredMarker(startOvertime(s, e.possession ?? s.possession), e.id, 2);
  }

  // The possession logged with each entry is what the scorer saw, so it wins
  // over the rebuilt state. If they disagree, take the entry's own field spot.
  if (!isMarker(e) && e.possession && e.possession !== s.possession) {
    s = clone(s);
    s.possession = e.possession;
    delete s.awaitingInterceptionInfo;
    delete s.interceptionTeam;
    if (isSnap(e)) {
      s.down = e.down || 1;
      s.yardsToGo = e.yardsToGo;
      s.lineOfScrimmage = e.lineOfScrimmage;
      s.firstDownTarget = e.firstDownTarget || getFirstDownTargetLine(e.lineOfScrimmage, null);
    }
  }

  switch (e.playType) {
    case "half_end":
      s = endHalf(s, e.possession ?? "team");
      break;
    case "overtime_start":
      s = startOvertime(s, e.possession ?? "team");
      break;
    case "score_adjustment":
      s = adjustScore(s, e.possession ?? "team", e.points ?? 0);
      break;
    case "onside":
      s = recordOnside(s, e.possession ?? flipPossession(s.possession), onsideOutcomeOf(e));
      if (s.awaitingInterceptionInfo) {
        if (e.interceptionReturnTD) s = handleInterceptionDetails(s, true, 0);
        else if (e.returnSpot != null) s = handleInterceptionDetails(s, false, e.returnSpot);
      }
      break;
    case "spot_adjustment":
      s = setSpot(s, {
        possession: e.possession ?? s.possession,
        down: e.down,
        lineOfScrimmage: e.lineOfScrimmage,
        firstDownTarget: e.firstDownTarget,
      });
      break;
    case "point_after":
      s = e.isOvertimeConversion
        ? handleOvertimeConversion(s, { type: e.attempt ?? 1, success: Boolean(e.success) })
        : recordPointAfter(s, {
            type: e.attempt ?? 1,
            success: Boolean(e.success),
            playType: e.rusher ? "run" : "pass",
            passer: e.passer ?? null,
            receiver: e.receiver ?? null,
            rusher: e.rusher ?? null,
          });
      break;
    case "penalty":
      s = recordPenalty(s, {
        yards: Math.abs(e.yards ?? 0),
        onOffense: Boolean(e.onOffense),
        lossOfDown: Boolean(e.lossOfDown),
        automaticFirstDown: e.automaticFirstDown,
        penaltyCode: e.penaltyCode,
        penaltyName: e.penaltyName,
        timing: e.penaltyTiming,
      });
      break;
    default: {
      s = addPlay(s, playDataFrom(e, s.possession));
      // An interception's return is logged after the play; keep it with a
      // penalty that wiped the interception out.
      const row = s.plays[s.plays.length - 1];
      const asLogged = withLoggedOutcome(e);
      if (row?.playPenalty?.logged && asLogged.interception) {
        if (asLogged.interceptionReturnTD) row.playPenalty.logged.interceptionReturnTD = true;
        if (asLogged.returnSpot != null) row.playPenalty.logged.returnSpot = asLogged.returnSpot;
      }
      if (s.awaitingInterceptionInfo) {
        if (asLogged.interceptionReturnTD) {
          s = handleInterceptionDetails(s, true, 0);
        } else if (asLogged.returnSpot != null) {
          s = handleInterceptionDetails(s, false, asLogged.returnSpot);
        } else if (next) {
          // Older games didn't store the return spot; the next snap starts there.
          s = handleInterceptionDetails(s, false, next.lineOfScrimmage ?? 5);
        } else if (!original.awaitingInterceptionInfo) {
          s = handleInterceptionDetails(s, false, original.lineOfScrimmage);
        }
      }
    }
  }
  keepIdentity(s, e);
  return s;
}

/**
 * Add a player to this game's roster mid-game (a late arrival or a player
 * called up from another team) so plays can credit them. Players already on
 * the game roster are left as they are.
 */
export function addRosterPlayer(state: GameState, player: RosterEntry): GameState {
  const roster = state.roster ?? [];
  if (roster.some((p) => p.id === player.id)) return state;
  const entry = { id: player.id, name: player.name, number: player.number };
  return {
    ...state,
    roster: [...roster, entry],
    playerStats: {
      ...state.playerStats,
      [player.id]: state.playerStats[player.id] ?? makeEmptyPlayerStats(player.name, player.number),
    },
  };
}

/**
 * Rebuilds a game's score, field state and stats by replaying its log. Used
 * for undo and for play-by-play edits, so every stat stays consistent with
 * the plays. With keepStatus, a finished game stays finished (its result is
 * recomputed) and a pending overtime setup stays pending.
 */
export function rebuildGame(
  state: GameState,
  entries: Play[] = state.plays,
  { keepStatus = true }: { keepStatus?: boolean } = {},
): GameState {
  const first = openingPossession(state);
  let g = makeInitialGameState(state.roster ?? [], first, state.teamName, state.opponentName);
  // Players logged in stats but missing from the roster keep their stat line.
  for (const [id, ps] of Object.entries(state.playerStats ?? {})) {
    g.playerStats[id] ??= makeEmptyPlayerStats(ps.name, ps.number);
  }
  entries.forEach((e, i) => {
    g = applyEntry(g, e, entries[i + 1], state);
  });
  if (keepStatus) {
    if (state.awaitingOvertimeSetup && !g.isOvertime) g.awaitingOvertimeSetup = true;
    if (
      state.completed &&
      !g.completed &&
      !g.awaitingOvertimeConversion &&
      !g.awaitingInterceptionInfo &&
      !g.awaitingOvertimeSetup
    ) {
      g = markGameCompleted(g);
    }
  }
  return g;
}

/** States after each entry, for showing the score and situation in the play-by-play. */
export function replayTimeline(state: GameState, entries: Play[] = state.plays): GameState[] {
  const out: GameState[] = [];
  const first = openingPossession(state);
  let g = makeInitialGameState(state.roster ?? [], first, state.teamName, state.opponentName);
  for (const [id, ps] of Object.entries(state.playerStats ?? {})) {
    g.playerStats[id] ??= makeEmptyPlayerStats(ps.name, ps.number);
  }
  entries.forEach((e, i) => {
    g = applyEntry(g, e, entries[i + 1], state);
    out.push(g);
  });
  return out;
}
