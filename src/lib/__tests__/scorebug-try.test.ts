import { afterEach, describe, expect, it, vi } from "vitest";
import { addPlay, awaitingPointAfter, lastTryResult, recordPointAfter } from "../game-engine";
import {
  overlayFrames,
  scorebugFromGameState,
  tryResultLabel,
  type OverlayScoreboardRow,
} from "../scorebug";
import { overlaySegments, scorebugAt, scorebugTimeline } from "../film/sync";
import { makeGameState } from "./helpers";

const T0 = Date.parse("2026-11-21T19:00:00.000-08:00");
afterEach(() => vi.useRealTimers());

const td = () =>
  addPlay(makeGameState({ possession: "team" }), {
    possession: "team",
    playType: "pass",
    yards: 20,
    complete: true,
    touchdown: true,
  });

describe("touchdown and try on the scoreboard", () => {
  it("shows TOUCHDOWN until the try, with the scoring team still on the ball", () => {
    const g = td();
    expect(awaitingPointAfter(g)).toBe(true);
    const bug = scorebugFromGameState(g, "W", "R");
    expect(bug.primaryLabel).toBe("TOUCHDOWN");
    expect(bug.downLabel).toBeNull();
    expect(bug.fieldLabel).toBeNull();
    expect(bug.possession).toBe("team");
    expect(bug.teamScore).toBe(6);
  });

  it("shows the try's result when asked, else the next possession", () => {
    const g = recordPointAfter(td(), { type: 3, success: false });
    expect(awaitingPointAfter(g)).toBe(false);
    expect(lastTryResult(g)).toEqual({ attempt: 3, success: false, overtime: false });
    expect(scorebugFromGameState(g, "W", "R", { showTryResult: true }).primaryLabel).toBe("3-PT TRY: NO GOOD");
    const next = scorebugFromGameState(g, "W", "R");
    expect(next.primaryLabel).toBe("1st & 12");
    expect(next.possession).toBe("opponent");
  });

  it("labels tries", () => {
    expect(tryResultLabel({ attempt: 1, success: true, overtime: false })).toBe("1-PT TRY: GOOD");
    expect(tryResultLabel({ attempt: 2, success: true, overtime: true })).toBe("OT 2-PT TRY: GOOD");
  });
});

describe("overlay frames", () => {
  const row: OverlayScoreboardRow = {
    team_name: "W", opponent_name: "R", team_score: 7, opponent_score: 0, possession: "opponent", half: "1",
    overtime_round: 0, down: 1, yards_to_go: 12, line_of_scrimmage: 5, first_down_target: 17,
    completed: false, awaiting_ot_conversion: false, has_game: true,
  };

  it("shows a fresh try for its remaining time, then the next down", () => {
    const f = overlayFrames({ ...row, last_try_attempt: 1, last_try_success: true, last_try_overtime: false, last_try_remaining_ms: 3000 });
    expect(f.tryResult?.primaryLabel).toBe("1-PT TRY: GOOD");
    expect(f.tryMs).toBe(3000);
    expect(f.after?.primaryLabel).toBe("1st & 12");
  });

  it("skips an old try", () => {
    const f = overlayFrames({ ...row, last_try_attempt: 1, last_try_success: true, last_try_remaining_ms: 0 });
    expect(f.tryResult).toBeNull();
    expect(f.after?.primaryLabel).toBe("1st & 12");
  });

  it("shows TOUCHDOWN from the row", () => {
    expect(overlayFrames({ ...row, possession: "team", awaiting_try: true }).after?.primaryLabel).toBe("TOUCHDOWN");
  });

  it("shows PREGAME before the game is started, with no down or ball", () => {
    const f = overlayFrames({ ...row, team_score: 0, pregame: true });
    expect(f.tryResult).toBeNull();
    expect(f.after?.primaryLabel).toBe("PREGAME");
    expect(f.after?.downLabel).toBeNull();
    expect(f.after?.fieldLabel).toBeNull();
    expect(f.after?.possession).toBeNull();
    expect(f.after?.teamScore).toBe(0);
  });
});

describe("film downloads", () => {
  it("show TOUCHDOWN, then the try's result for 5 seconds, then the next down", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 10_000);
    let g = td();
    vi.setSystemTime(T0 + 40_000);
    g = recordPointAfter(g, { type: 2, success: true });
    const tl = scorebugTimeline(g, "W", "R");
    expect(scorebugAt(tl, T0 + 20_000).primaryLabel).toBe("TOUCHDOWN");
    expect(scorebugAt(tl, T0 + 41_000).primaryLabel).toBe("2-PT TRY: GOOD");
    expect(scorebugAt(tl, T0 + 46_000).primaryLabel).toBe("1st & 12");
    const labels = overlaySegments(tl, T0 + 5_000, T0 + 60_000).map((s) => s.bug.primaryLabel);
    expect(labels).toEqual(["1st & 12", "TOUCHDOWN", "2-PT TRY: GOOD", "1st & 12"]);
  });
});
