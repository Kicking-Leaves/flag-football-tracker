import { describe, expect, it, vi } from "vitest";
import { addPlay } from "../game-engine";
import {
  buildClipItems,
  buildPlayItems,
  cameraBaseMs,
  cutRange,
  exportFileName,
  nudgeForSnap,
  overlaySegments,
  scorebugAt,
  scorebugTimeline,
  suggestHourShift,
  videoSecondsAt,
  wallAtVideo,
  estimatePlayMs,
  estimatePlayWindow,
  estimateScorerDelayMs,
  LEAD_IN_MS,
  AFTER_WHISTLE_MS,
  timesFromFilmSnap,
  keepFilmTimes,
  insertedPlayTime,
  shiftLocalIso,
} from "../film/sync";
import type { FilmClip } from "../film/types";
import type { GameState, Play, PlayData } from "../types";
import { makeGameState, PLAYER_QB, PLAYER_WR } from "./helpers";

const T0 = Date.parse("2026-11-21T19:00:00.000-08:00");

const pass = (yards: number, o: Partial<PlayData> = {}): PlayData => ({
  possession: "team",
  playType: "pass",
  yards,
  complete: true,
  passer: PLAYER_QB.id,
  receiver: PLAYER_WR.id,
  ...o,
});

/** Plays logged at T0 + the given seconds. */
function gameWithPlaysAt(seconds: number[], plays: PlayData[]): GameState {
  let g = makeGameState();
  seconds.forEach((s, i) => {
    vi.setSystemTime(T0 + s * 1000);
    g = addPlay(g, plays[i]);
  });
  vi.useRealTimers();
  return g;
}

describe("camera sync", () => {
  const camera = { recorded_start_at: new Date(T0 - 120_000).toISOString(), duration_ms: 3_600_000, nudge_ms: 0 };

  it("maps wall time to video time and back, with the nudge", () => {
    const base = cameraBaseMs(camera, [])!;
    expect(videoSecondsAt(camera, base, T0)).toBe(120);
    const nudged = { ...camera, nudge_ms: 1500 };
    expect(videoSecondsAt(nudged, base, T0)).toBe(121.5);
    expect(wallAtVideo(nudged, base, 121.5)).toBe(T0);
  });

  it("falls back to a minute before the first logged play without a start time", () => {
    vi.useFakeTimers();
    const g = gameWithPlaysAt([30], [pass(5)]);
    expect(cameraBaseMs({ recorded_start_at: null }, g.plays)).toBe(T0 + 30_000 - 60_000);
    expect(cameraBaseMs({ recorded_start_at: null }, [])).toBeNull();
  });

  it("puts the snap SNAP_LEAD_MS into the play's window after a manual sync", () => {
    const base = cameraBaseMs(camera, [])!;
    const windowStart = T0 - 20_000;
    // The reviewer found the snap at 250.0s in the video.
    const nudge = nudgeForSnap(base, windowStart, 250);
    expect(videoSecondsAt({ nudge_ms: nudge }, base, windowStart + 3000)).toBeCloseTo(250, 6);
  });

  it("suggests a whole-hour shift when the camera clock was local time stored as UTC", () => {
    const base = cameraBaseMs(camera, [])!;
    const logged = [T0 + 8 * 3_600_000, T0 + 8 * 3_600_000 + 600_000];
    expect(suggestHourShift(camera, base, logged)).toBe(-8);
    expect(suggestHourShift(camera, base, [T0, T0 + 60_000])).toBeNull();
  });

  it("cuts only the part the camera recorded", () => {
    const base = cameraBaseMs(camera, [])!;
    expect(cutRange(camera, base, T0 - 200_000, T0 - 110_000)).toEqual({
      startMs: 0,
      endMs: 10_000,
      startAt: T0 - 120_000,
      endAt: T0 - 110_000,
    });
    expect(cutRange(camera, base, T0 - 500_000, T0 - 400_000)).toBeNull();
  });
});

describe("plays and clips on the timeline", () => {
  it("windows each timestamped play, numbering every play, with coach adjustments", () => {
    vi.useFakeTimers();
    const g = gameWithPlaysAt([10, 40, 70], [pass(5), pass(30, { touchdown: false }), pass(0, { complete: false, interception: true })]);
    // An old play without a timestamp keeps its number but can't be shown.
    delete g.plays[0].recordedAt;
    const adjust: Pick<FilmClip, "play_id" | "start_at" | "end_at">[] = [
      { play_id: g.plays[1].id, start_at: new Date(T0 + 15_000).toISOString(), end_at: new Date(T0 + 45_000).toISOString() },
    ];
    const items = buildPlayItems(g.plays, adjust);
    expect(items.map((i) => i.number)).toEqual([2, 3]);
    expect(items[0]).toMatchObject({ startAt: T0 + 15_000, endAt: T0 + 45_000, adjusted: true, label: "Play 2 (2nd & 7)" });
    const est = estimatePlayWindow(g.plays[2], T0 + 70_000);
    expect(items[1]).toMatchObject({ startAt: est.startAt, endAt: est.endAt, adjusted: false, turnover: true, snapLogged: false });
    expect(items[0].players).toEqual([PLAYER_QB.id, PLAYER_WR.id]);
  });

  it("lists custom clips by start time, leaving out play adjustments", () => {
    const row = (id: string, start: number, title: string | null, play_id: number | null = null): FilmClip => ({
      id, game_id: "g", team_id: "t", play_id, title, created_by: null, created_at: "",
      start_at: new Date(T0 + start).toISOString(), end_at: new Date(T0 + start + 5000).toISOString(),
    });
    const items = buildClipItems([row("b", 9000, "Second"), row("a", 1000, "First"), row("p", 0, null, 123)]);
    expect(items.map((c) => c.title)).toEqual(["First", "Second"]);
  });
});

describe("scoreboard over time", () => {
  it("shows the score after each play from its logged time on", () => {
    vi.useFakeTimers();
    const g = gameWithPlaysAt([10, 40], [pass(10), pass(40, { touchdown: true })]);
    const tl = scorebugTimeline(g, "Woodinville", "Redmond");
    expect(scorebugAt(tl, T0).primaryLabel).toBe("1st & 12");
    expect(scorebugAt(tl, T0 + 11_000).teamScore).toBe(0);
    expect(scorebugAt(tl, T0 + 41_000).teamScore).toBe(6);
    expect(scorebugAt(tl, T0 + 41_000).teamName).toBe("Woodinville");
  });

  it("splits a cut into stretches where the scoreboard changes", () => {
    vi.useFakeTimers();
    const g = gameWithPlaysAt([10, 40], [pass(10), pass(40, { touchdown: true })]);
    const tl = scorebugTimeline(g, "W", "R");
    const segs = overlaySegments(tl, T0 + 20_000, T0 + 44_000);
    expect(segs.map((s) => [s.fromMs, s.toMs])).toEqual([
      [0, 20_000],
      [20_000, 24_000],
    ]);
    expect(segs[1].bug.teamScore).toBe(6);
    // Nothing changes inside this stretch: one segment.
    expect(overlaySegments(tl, T0 + 12_000, T0 + 30_000)).toHaveLength(1);
  });
});

describe("download names", () => {
  it("names files like the design doc, without characters files can't hold", () => {
    expect(
      exportFileName({ gameDate: "2026-11-21", opponent: "Eagles", label: "Play 12 (2nd & 6)", camera: "Sideline", overlay: false }),
    ).toBe("2026-11-21 vs Eagles – Play 12 (2nd & 6) – Sideline.mp4");
    expect(
      exportFileName({ gameDate: "2026-11-21T00:00:00Z", opponent: 'A/B "C"', label: "Clip", camera: "End:zone", overlay: true }),
    ).toBe("2026-11-21 vs A B C – Clip – End zone (scoreboard).mp4");
  });
});

describe("play windows", () => {
  const base = { id: 1, possession: "team", down: 1, yardsToGo: 12, lineOfScrimmage: 5 } as const;
  const logged = Date.parse("2026-12-01T16:40:00-08:00");

  it("estimates longer plays for bigger gains and fixed ones for sacks", () => {
    const run1 = estimatePlayMs({ ...base, playType: "run", yards: 1 });
    const run25 = estimatePlayMs({ ...base, playType: "run", yards: 25 });
    const inc = estimatePlayMs({ ...base, playType: "pass", yards: 0, complete: false });
    const pass5 = estimatePlayMs({ ...base, playType: "pass", yards: 10, complete: true });
    const pass25td = estimatePlayMs({ ...base, playType: "pass", yards: 25, complete: true, touchdown: true });
    expect(run1).toBeLessThan(run25);
    expect(inc).toBe(5000);
    expect(inc).toBeLessThan(pass5);
    expect(pass5).toBeLessThan(pass25td);
    expect(estimatePlayMs({ ...base, playType: "pass", yards: 0, sack: true, sackType: "coverage" })).toBe(7000);
    expect(estimatePlayMs({ ...base, playType: "pass", yards: -3, sack: true, sackType: "player" })).toBeLessThan(7000);
  });

  it("allows more scorer time for plays with more to enter", () => {
    const simple = estimateScorerDelayMs({ ...base, playType: "pass", yards: 0, complete: false });
    const pick = estimateScorerDelayMs({ ...base, playType: "pass", yards: 0, interception: true, defender: "cb" });
    expect(pick - simple).toBeGreaterThanOrEqual(2000);
    expect(pick - simple).toBeLessThanOrEqual(5000);
  });

  it("starts just before a logged snap and ends after the estimated play", () => {
    const snap = logged - 25_000;
    const e = { ...base, playType: "run" as const, yards: 10, snapAt: new Date(snap).toISOString() };
    const w = estimatePlayWindow(e, logged);
    expect(w.fromSnap).toBe(true);
    expect(w.startAt).toBe(snap - LEAD_IN_MS);
    expect(w.endAt).toBe(snap + estimatePlayMs(e) + AFTER_WHISTLE_MS + 2000);
    expect(w.endAt).toBeLessThanOrEqual(logged);
  });

  it("without a snap, covers the 12/1 Inglemoor plays' real starts", () => {
    // [play, seconds from the real snap to when it was logged]
    const cases: [Play, number][] = [
      [{ ...base, playType: "run", yards: 10 }, 38],
      [{ ...base, playType: "pass", yards: 0, complete: false }, 29],
      [{ ...base, playType: "run", yards: 7, firstDown: true }, 23],
      [{ ...base, playType: "pass", yards: 6, complete: true }, 22],
      [{ ...base, playType: "pass", yards: 3, complete: true }, 32],
    ];
    for (const [e, lag] of cases) {
      const w = estimatePlayWindow(e, logged);
      expect(w.fromSnap).toBe(false);
      expect(w.startAt).toBeLessThanOrEqual(logged - lag * 1000);
      expect(w.endAt).toBeLessThanOrEqual(logged);
    }
  });

  it("ignores a snap after the play was logged", () => {
    const e = { ...base, playType: "run" as const, yards: 2, snapAt: new Date(logged + 5000).toISOString() };
    expect(estimatePlayWindow(e, logged).fromSnap).toBe(false);
  });
});

describe("Log Snap", () => {
  it("is saved on the entry and survives a rebuild after an edit", async () => {
    const { rebuildGame, recordPenalty } = await import("../game-engine");
    const snap = "2026-12-01T16:36:02.000-08:00";
    let g = makeGameState({ possession: "team" });
    g = addPlay(g, { possession: "team", playType: "run", yards: 4, snapAt: snap });
    g = recordPenalty(g, { yards: 5, onOffense: false, lossOfDown: false, snapAt: snap });
    g = addPlay(g, { possession: "team", playType: "run", yards: 2 });
    expect(g.plays.map((p) => p.snapAt)).toEqual([snap, snap, undefined]);

    const edited = g.plays.map((p, i) => (i === 0 ? { ...p, yards: 6 } : p));
    const after = rebuildGame(g, edited);
    expect(after.plays.map((p) => p.snapAt)).toEqual([snap, snap, undefined]);
    expect(after.plays[0].yards).toBe(6);
  });
});

describe("Set snap here", () => {
  const base = { id: 7, possession: "opponent", down: 1, yardsToGo: 16, lineOfScrimmage: 17 } as const;
  const snap = Date.parse("2026-12-01T16:43:27-08:00");

  it("gives a play added after the game a time, so it shows on film", () => {
    const e: Play = { ...base, playType: "run", yards: 1, flagPull: true, defender: "kai" };
    expect(buildPlayItems([e], [])).toHaveLength(0);
    const timed = { ...e, ...timesFromFilmSnap(e, snap) };
    expect(timed.timedFromFilm).toBe(true);
    const [item] = buildPlayItems([timed], []);
    expect(item.snapLogged).toBe(true);
    expect(item.startAt).toBe(snap - LEAD_IN_MS);
    expect(item.endAt).toBeGreaterThan(snap);
  });

  it("keeps a logged time that follows the snap, and replaces one before it", () => {
    const logged = new Date(snap + 25_000).toISOString();
    const e: Play = { ...base, playType: "run", yards: 1, recordedAt: logged };
    expect(timesFromFilmSnap(e, snap).recordedAt).toBe(logged);
    const early: Play = { ...e, recordedAt: new Date(snap - 60_000).toISOString() };
    expect(Date.parse(timesFromFilmSnap(early, snap).recordedAt!)).toBeGreaterThan(snap);
  });
});

describe("scoring tags", () => {
  it("marks safeties and good tries", () => {
    const at = (s: number) => new Date(T0 + s * 1000).toISOString();
    const base = { id: 1, down: 1, yardsToGo: 12, lineOfScrimmage: 5, possession: "team" } as Play;
    const plays: Play[] = [
      { ...base, id: 1, playType: "pass", complete: false, safety: true, recordedAt: at(10) },
      { ...base, id: 2, playType: "point_after", isPointAfter: true, attempt: 2, success: true, points: 2, recordedAt: at(40) },
      { ...base, id: 3, playType: "point_after", isPointAfter: true, attempt: 3, success: false, points: 0, recordedAt: at(70) },
      { ...base, id: 4, playType: "run", yards: 3, recordedAt: at(100) },
    ];
    const items = buildPlayItems(plays, []);
    expect(items.map((p) => [p.safety, p.tryPoints])).toEqual([
      [true, 0],
      [false, 2],
      [false, 0],
      [false, 0],
    ]);
  });
});

describe("keepFilmTimes", () => {
  it("keeps snaps set on film when an older copy of the game is saved", () => {
    const base = { down: 1, yardsToGo: 12, lineOfScrimmage: 5, possession: "team", playType: "run" } as Play;
    const stale: Play[] = [
      { ...base, id: 1, yards: 7, recordedAt: "2026-12-10T18:00:20Z" },
      { ...base, id: 2, yards: 3 }, // inserted after the game, no time yet
    ];
    const saved: Play[] = [
      { ...base, id: 1, yards: 5, recordedAt: "2026-12-10T18:00:20Z" },
      { ...base, id: 2, yards: 3, snapAt: "2026-12-10T18:01:00Z", recordedAt: "2026-12-10T18:01:10Z", timedFromFilm: true },
    ];
    const out = keepFilmTimes(stale, saved);
    expect(out[0]).toBe(stale[0]); // the edit wins
    expect(out[1]).toMatchObject({ yards: 3, snapAt: "2026-12-10T18:01:00Z", recordedAt: "2026-12-10T18:01:10Z", timedFromFilm: true });
  });
});

describe("insertedPlayTime", () => {
  const t = (s: string) => ({ recordedAt: `2026-12-10T19:${s}.000-08:00` });
  it("is 15 seconds after the previous play, in its offset", () => {
    expect(insertedPlayTime([t("04:30"), t("06:00")], 1)).toBe("2026-12-10T19:04:45.000-08:00");
  });
  it("skips untimed entries before it", () => {
    expect(insertedPlayTime([t("04:30"), {}], 2)).toBe("2026-12-10T19:04:45.000-08:00");
  });
  it("splits the gap when the next play is under 30 seconds away", () => {
    expect(insertedPlayTime([t("04:30"), t("04:50")], 1)).toBe("2026-12-10T19:04:40.000-08:00");
  });
  it("goes 15 seconds before the next play when inserted first", () => {
    expect(insertedPlayTime([t("04:30")], 0)).toBe("2026-12-10T19:04:15.000-08:00");
  });
  it("is undefined with nothing timed", () => {
    expect(insertedPlayTime([{}], 1)).toBeUndefined();
  });
  it("crosses midnight and keeps a positive offset", () => {
    expect(shiftLocalIso("2026-12-10T23:59:50.000+05:30", 15_000)).toBe("2026-12-11T00:00:05.000+05:30");
  });
});
