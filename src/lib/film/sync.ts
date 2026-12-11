// Lining up logged plays with camera video. Pure functions only, shared by the
// film review screen and the download request handler.
//
// Everything is anchored on real-world time ("wall" time, epoch ms):
//   - a play's logged time comes from Play.recordedAt (the scorer's tap);
//   - a camera's video second 0 is its recording start (from the file), and
//     the camera's nudge corrects any clock difference:
//
//       video seconds = (wall - base + nudge) / 1000
//
// so one play maps onto every camera without storing per-camera offsets.

import type { GameState, Play, Possession } from "@/lib/types";
import { isMarker, makeInitialGameState, replayTimeline } from "@/lib/game-engine";
import { TRY_RESULT_MS, ordinal, scorebugFromGameState, type ScorebugData } from "@/lib/scorebug";
import type { FilmClip } from "./types";

/** The play's snap sits this long after the start of its window once synced. */
export const SNAP_LEAD_MS = 3000;

export interface SyncCamera {
  recorded_start_at: string | null;
  duration_ms: number | null;
  nudge_ms: number;
}

export function entryWallMs(e: Pick<Play, "recordedAt">): number | null {
  if (!e.recordedAt) return null;
  const t = Date.parse(e.recordedAt);
  return Number.isFinite(t) ? t : null;
}

// ---------- Where a play sits in time ----------
//
// A play's window runs from a little before the snap (breaking the huddle,
// formation, motion) to a little after the whistle. With a Log Snap tap the
// snap is known; otherwise it's worked back from when the play was logged:
//
//   whistle ≈ logged − scorer delay      snap ≈ whistle − play length
//
// Play length and scorer delay are estimates from the play itself (a long
// run takes longer than a short one; an interception takes longer to log
// than an incomplete pass). The scorer delay varies a lot from play to play
// (14–26 s at the 12/1 jamboree), so windows without a snap carry extra slack.

/** Before the snap: breaking the huddle, formation, motion. */
export const LEAD_IN_MS = 6000;
/** After the whistle. */
export const AFTER_WHISTLE_MS = 2000;
/** Typical time from the whistle to the scorer tapping Record. */
export const BASE_SCORER_DELAY_MS = 20000;
/** Extra room without a snap, since the scorer delay varies. */
export const NO_SNAP_SLACK_MS = 8000;

const clampMs = (ms: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, ms));

/** Estimated time from snap to whistle. */
export function estimatePlayMs(e: Play): number {
  const gain = Math.max(0, e.yards ?? 0);
  let s: number;
  if (e.playType === "coverage_sack" || (e.sack && e.sackType === "coverage")) s = 7; // the 7-second count
  else if (e.sack) s = 4;
  else if (e.playType === "punt") s = 6;
  else if (e.playType === "penalty") s = 4;
  else if (e.isPointAfter || e.isOvertimeConversion) s = e.attempt === 1 ? 4 : 5;
  else if (e.playType === "pass") {
    // Incompletions: 5 s (the ball's in the air, then the whistle).
    if (e.interception) s = e.interceptionReturnTD ? 9 : 6;
    else if (!e.complete) s = 5;
    else s = 4 + gain * 0.18; // 5 yds ≈ 5 s, 25 yds ≈ 8.5 s
  } else if (e.playType === "run") s = 2.5 + gain * 0.2; // 1 yd ≈ 2.7 s, 25 yds ≈ 7.5 s
  else s = 5;
  if (e.touchdown) s += 1;
  if (e.fumble) s += 1;
  return clampMs(s * 1000, 2000, 15000);
}

/** Estimated time from the whistle to the scorer tapping Record: more to enter, longer. */
export function estimateScorerDelayMs(e: Play): number {
  let extra = 0;
  if (e.interception) extra += 3; // return spot
  if (e.fumble) extra += 2;
  if (e.playType === "penalty") extra += 3; // pick the penalty
  if (e.touchdown || e.interceptionReturnTD || e.fumbleReturnTD) extra += 2;
  if (e.defender) extra += 1;
  if (e.defender2) extra += 1;
  return BASE_SCORER_DELAY_MS + extra * 1000;
}

/**
 * A play's times once a coach marks its snap on film: the snap, and for a
 * play with no logged time (added after the game), a logged time just after
 * the estimated play so its window and the scoreboard line up.
 */
export function timesFromFilmSnap(e: Play, snapWall: number): Pick<Play, "snapAt" | "recordedAt" | "timedFromFilm"> {
  // Keep the logged time unless there isn't one, or it's before the snap.
  const logged = e.recordedAt ? Date.parse(e.recordedAt) : NaN;
  const recordedAt =
    Number.isFinite(logged) && logged >= snapWall
      ? e.recordedAt!
      : new Date(snapWall + estimatePlayMs(e) + AFTER_WHISTLE_MS + 2000).toISOString();
  return { snapAt: new Date(snapWall).toISOString(), recordedAt, timedFromFilm: true };
}

/**
 * Keeps snap times a coach set on film (possibly from another device since
 * this copy of the game was loaded) when saving play-by-play edits.
 */
export function keepFilmTimes(entries: Play[], saved: Play[]): Play[] {
  const fromFilm = new Map(saved.filter((e) => e.timedFromFilm).map((e) => [e.id, e]));
  if (fromFilm.size === 0) return entries;
  return entries.map((e) => {
    const f = fromFilm.get(e.id);
    return f && !e.timedFromFilm ? { ...e, snapAt: f.snapAt, recordedAt: f.recordedAt, timedFromFilm: true } : e;
  });
}

/** The play's window in wall time, from its Log Snap tap or worked back from when it was logged. */
export function estimatePlayWindow(e: Play, loggedAt: number): { startAt: number; endAt: number; fromSnap: boolean } {
  const length = estimatePlayMs(e);
  const snap = e.snapAt ? Date.parse(e.snapAt) : NaN;
  if (Number.isFinite(snap) && snap <= loggedAt && loggedAt - snap <= 3 * 60_000) {
    const startAt = snap - LEAD_IN_MS;
    // The play ended before it was logged.
    const endAt = Math.max(startAt + 4000, Math.min(loggedAt, snap + length + AFTER_WHISTLE_MS + 2000));
    return { startAt, endAt, fromSnap: true };
  }
  const whistle = loggedAt - estimateScorerDelayMs(e);
  return {
    startAt: whistle - length - LEAD_IN_MS - NO_SNAP_SLACK_MS,
    endAt: Math.min(loggedAt, whistle + AFTER_WHISTLE_MS + NO_SNAP_SLACK_MS),
    fromSnap: false,
  };
}

/**
 * Wall time of the camera's video second 0, before the nudge. Cameras whose
 * file had no start time fall back to a minute before the first logged play;
 * the sync screen then fixes them with the nudge.
 */
export function cameraBaseMs(camera: Pick<SyncCamera, "recorded_start_at">, plays: Play[]): number | null {
  if (camera.recorded_start_at) {
    const t = Date.parse(camera.recorded_start_at);
    if (Number.isFinite(t)) return t;
  }
  for (const e of plays) {
    const t = entryWallMs(e);
    if (t !== null) return t - 60_000;
  }
  return null;
}

export function videoSecondsAt(camera: Pick<SyncCamera, "nudge_ms">, base: number, wall: number): number {
  return (wall - base + camera.nudge_ms) / 1000;
}

export function wallAtVideo(camera: Pick<SyncCamera, "nudge_ms">, base: number, seconds: number): number {
  return base + seconds * 1000 - camera.nudge_ms;
}

/** Whether a wall-time range overlaps the camera's recording at all. */
export function onCamera(camera: SyncCamera, base: number, startAt: number, endAt: number): boolean {
  if (!camera.duration_ms) return false;
  const a = videoSecondsAt(camera, base, startAt);
  const b = videoSecondsAt(camera, base, endAt);
  return b > 0 && a < camera.duration_ms / 1000;
}

/**
 * The nudge that puts a play's snap SNAP_LEAD_MS into its window, given the
 * video second where the reviewer says the snap is.
 */
export function nudgeForSnap(base: number, windowStartAt: number, snapSeconds: number): number {
  return Math.round(snapSeconds * 1000 - (windowStartAt + SNAP_LEAD_MS - base));
}

/**
 * Cameras often store local time as if it were UTC. When most plays fall
 * outside the video but a whole-hour shift would put them inside, returns
 * that shift in hours (e.g. -8); otherwise null.
 */
export function suggestHourShift(camera: SyncCamera, base: number, loggedTimes: number[]): number | null {
  if (!camera.duration_ms || loggedTimes.length === 0) return null;
  const durationS = camera.duration_ms / 1000;
  const covered = (nudge: number) =>
    loggedTimes.filter((t) => {
      const s = videoSecondsAt({ nudge_ms: nudge }, base, t);
      return s >= 0 && s <= durationS;
    }).length;
  const half = Math.ceil(loggedTimes.length / 2);
  if (covered(camera.nudge_ms) >= half) return null;
  let best: { hours: number; count: number } | null = null;
  for (let h = -14; h <= 14; h++) {
    if (h === 0) continue;
    const count = covered(camera.nudge_ms + h * 3_600_000);
    if (!best || count > best.count) best = { hours: h, count };
  }
  return best && best.count >= half ? best.hours : null;
}

// ---------- Plays and clips on the timeline ----------

export interface FilmPlayItem {
  kind: "play";
  key: string;
  id: number;
  /** 1-based position among the game's plays (markers excluded). */
  number: number;
  entry: Play;
  loggedAt: number;
  startAt: number;
  endAt: number;
  /** A coach moved this play's start or end. */
  adjusted: boolean;
  /** The scorer tapped Log Snap for this play. */
  snapLogged: boolean;
  label: string;
  /** Player ids involved, for the player filter. */
  players: string[];
  touchdown: boolean;
  /** The offense gave up a safety. */
  safety: boolean;
  /** Points from a good try (PAT, 2- or 3-pt, OT conversion); 0 otherwise. */
  tryPoints: number;
  turnover: boolean;
  penalty: boolean;
  /** A foul on the play that was accepted or offsetting. */
  flag: boolean;
}

export interface FilmClipItem {
  kind: "clip";
  key: string;
  id: string;
  title: string;
  startAt: number;
  endAt: number;
}

export type FilmItem = FilmPlayItem | FilmClipItem;

/** "Play 12 (2nd & 6)", "Play 13 (2-pt try)". */
export function playLabel(number: number, p: Play): string {
  if (p.isOvertimeConversion) return `Play ${number} (OT ${p.attempt ?? ""}-pt try)`.replace(" -pt", "-pt");
  if (p.isPointAfter) return `Play ${number} (${p.attempt === 1 ? "PAT" : `${p.attempt}-pt try`})`;
  if (p.playType === "penalty") return `Play ${number} (penalty)`;
  return `Play ${number} (${ordinal(p.down)} & ${p.yardsToGo})`;
}

/** Logged plays that have a timestamp, with their windows (adjusted where a coach moved them). */
export function buildPlayItems(
  plays: Play[],
  clips: Pick<FilmClip, "play_id" | "start_at" | "end_at">[],
): FilmPlayItem[] {
  const adjustments = new Map<number, { start: number; end: number }>();
  for (const c of clips) {
    if (c.play_id !== null) adjustments.set(Number(c.play_id), { start: Date.parse(c.start_at), end: Date.parse(c.end_at) });
  }
  const items: FilmPlayItem[] = [];
  let number = 0;
  for (const entry of plays) {
    if (isMarker(entry)) continue;
    number += 1;
    const loggedAt = entryWallMs(entry);
    if (loggedAt === null) continue;
    const adj = adjustments.get(entry.id);
    const est = adj ? null : estimatePlayWindow(entry, loggedAt);
    items.push({
      kind: "play",
      key: `p${entry.id}`,
      id: entry.id,
      number,
      entry,
      loggedAt,
      startAt: adj?.start ?? est!.startAt,
      endAt: adj?.end ?? est!.endAt,
      adjusted: Boolean(adj),
      snapLogged: Boolean(est?.fromSnap || (adj && entry.snapAt)),
      label: playLabel(number, entry),
      players: [entry.passer, entry.receiver, entry.rusher, entry.defender, entry.defender2].filter((x): x is string => Boolean(x)),
      touchdown: Boolean(entry.touchdown || entry.interceptionReturnTD || entry.fumbleReturnTD),
      safety: Boolean(entry.safety),
      tryPoints:
        (entry.isPointAfter || entry.isOvertimeConversion) && entry.success ? (entry.points ?? entry.attempt ?? 0) : 0,
      turnover: Boolean(entry.interception || entry.fumble === "lost" || entry.turnover),
      penalty: entry.playType === "penalty" || Boolean(entry.playPenalty),
      flag: Boolean(entry.playPenalty && entry.playPenalty.result !== "declined"),
    });
  }
  return items;
}

export function buildClipItems(clips: FilmClip[]): FilmClipItem[] {
  return clips
    .filter((c) => c.play_id === null)
    .map((c) => ({
      kind: "clip" as const,
      key: `c${c.id}`,
      id: c.id,
      title: c.title ?? "Clip",
      startAt: Date.parse(c.start_at),
      endAt: Date.parse(c.end_at),
    }))
    .sort((a, b) => a.startAt - b.startAt);
}

/** Which side had the ball on a logged play. */
export function offenseOf(item: FilmPlayItem): Possession | undefined {
  return item.entry.possession;
}

// ---------- Scoreboard over time ----------

export interface ScorebugTimeline {
  /** Before the first logged entry. */
  initial: ScorebugData;
  /** The scoreboard after each timestamped entry, from its logged time on. */
  changes: { at: number; bug: ScorebugData }[];
}

export function scorebugTimeline(state: GameState, teamName: string, opponentName: string): ScorebugTimeline {
  const first =
    state.firstPossession ?? state.plays.find((e) => !isMarker(e) && e.possession)?.possession ?? state.possession;
  const initial = scorebugFromGameState(makeInitialGameState([], first), teamName, opponentName);
  const states = replayTimeline(state);
  const changes: ScorebugTimeline["changes"] = [];
  let last = -Infinity;
  // After a try, its result shows for TRY_RESULT_MS, then the next possession.
  let afterTry: { at: number; bug: ScorebugData } | null = null;
  state.plays.forEach((e, i) => {
    const t = entryWallMs(e);
    if (t === null || !states[i]) return;
    // Entries are applied in log order; a timestamp earlier than the one
    // before it (an entry inserted later) takes effect with its neighbour.
    last = Math.max(last, t);
    if (afterTry && afterTry.at < last) changes.push(afterTry);
    afterTry = null;
    const bug = scorebugFromGameState(states[i], teamName, opponentName);
    if (e.playType === "point_after" && !states[i].completed) {
      changes.push({ at: last, bug: scorebugFromGameState(states[i], teamName, opponentName, { showTryResult: true }) });
      afterTry = { at: last + TRY_RESULT_MS, bug };
    } else {
      changes.push({ at: last, bug });
    }
  });
  if (afterTry) changes.push(afterTry);
  return { initial, changes };
}

export function scorebugAt(tl: ScorebugTimeline, wall: number): ScorebugData {
  let bug = tl.initial;
  for (const c of tl.changes) {
    if (c.at > wall) break;
    bug = c.bug;
  }
  return bug;
}

export interface OverlaySegment {
  /** Milliseconds from the start of the cut. */
  fromMs: number;
  toMs: number;
  bug: ScorebugData;
}

/** What the scoreboard shows during a cut, merged where nothing changes. */
export function overlaySegments(tl: ScorebugTimeline, startAt: number, endAt: number): OverlaySegment[] {
  const total = Math.round(endAt - startAt);
  const segments: OverlaySegment[] = [{ fromMs: 0, toMs: total, bug: scorebugAt(tl, startAt) }];
  for (const c of tl.changes) {
    if (c.at <= startAt || c.at >= endAt) continue;
    const at = Math.round(c.at - startAt);
    const prev = segments[segments.length - 1];
    if (JSON.stringify(prev.bug) === JSON.stringify(c.bug)) continue;
    if (at <= prev.fromMs) {
      prev.bug = c.bug;
      continue;
    }
    prev.toMs = at;
    segments.push({ fromMs: at, toMs: total, bug: c.bug });
  }
  return segments;
}

// ---------- Downloads ----------

/** "2026-11-21 vs Eagles – Play 12 (2nd & 6) – Sideline.mp4" */
export function exportFileName(parts: {
  gameDate: string;
  opponent: string;
  label: string;
  camera: string;
  overlay: boolean;
}): string {
  const clean = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
  const base = [parts.gameDate.slice(0, 10), `vs ${clean(parts.opponent)}`].join(" ");
  const name = `${base} – ${clean(parts.label)} – ${clean(parts.camera)}${parts.overlay ? " (scoreboard)" : ""}`;
  return `${name.slice(0, 190)}.mp4`;
}

/** A wall-time range as a cut of one camera's video, or null if the camera didn't record it. */
export function cutRange(
  camera: SyncCamera,
  base: number,
  startAt: number,
  endAt: number,
): { startMs: number; endMs: number; startAt: number; endAt: number } | null {
  if (!camera.duration_ms) return null;
  const startMs = Math.max(0, Math.round(videoSecondsAt(camera, base, startAt) * 1000));
  const endMs = Math.min(camera.duration_ms, Math.round(videoSecondsAt(camera, base, endAt) * 1000));
  if (endMs - startMs < 500) return null;
  // The wall times actually covered, for the scoreboard.
  return {
    startMs,
    endMs,
    startAt: wallAtVideo(camera, base, startMs / 1000),
    endAt: wallAtVideo(camera, base, endMs / 1000),
  };
}

/** How long after the previous play an inserted play is timed by default. */
export const INSERTED_PLAY_GAP_MS = 15_000;

/** `iso` moved by `ms`, written in the same UTC offset ("…-08:00") it came with. */
export function shiftLocalIso(iso: string, ms: number): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const m = /([+-])(\d{2}):(\d{2})$/.exec(iso);
  const offsetMin = m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  const d = new Date(t + ms + offsetMin * 60_000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const suffix = m ? `${m[1]}${m[2]}:${m[3]}` : "Z";
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` +
    `.${pad(d.getUTCMilliseconds(), 3)}${suffix}`
  );
}

/**
 * A default logged time for a play inserted at `index` in the log: 15 seconds
 * after the closest earlier timed entry, or halfway to the next timed entry if
 * that comes sooner. With nothing timed before it, 15 seconds before the next.
 */
export function insertedPlayTime(entries: Pick<Play, "recordedAt">[], index: number): string | undefined {
  let prev: string | undefined;
  for (let i = Math.min(index, entries.length) - 1; i >= 0 && !prev; i--) {
    if (entryWallMs(entries[i]) !== null) prev = entries[i].recordedAt;
  }
  let next: string | undefined;
  for (let i = Math.max(index, 0); i < entries.length && !next; i++) {
    if (entryWallMs(entries[i]) !== null) next = entries[i].recordedAt;
  }
  if (prev) {
    const gap = next ? Date.parse(next) - Date.parse(prev) : Infinity;
    const shift = gap >= 0 && gap < 2 * INSERTED_PLAY_GAP_MS ? Math.round(gap / 2) : INSERTED_PLAY_GAP_MS;
    return shiftLocalIso(prev, shift) ?? undefined;
  }
  if (next) return shiftLocalIso(next, -INSERTED_PLAY_GAP_MS) ?? undefined;
  return undefined;
}
