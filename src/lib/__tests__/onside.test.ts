import { describe, expect, it } from "vitest";
import {
  addPlay,
  adjustScore,
  awaitingPointAfter,
  endHalf,
  handleInterceptionDetails,
  onsideAvailable,
  rebuildGame,
  recordOnside,
  recordPointAfter,
  undoLastPlay,
} from "../game-engine";
import { describeResult } from "../csv";
import type { GameState, PlayData } from "../types";
import { makeGameState, PLAYER_QB, PLAYER_WR } from "./helpers";

const td: PlayData = { possession: "team", playType: "pass", yards: 45, complete: true, touchdown: true, passer: PLAYER_QB.id, receiver: PLAYER_WR.id };
const names = { team: "Us", opponent: "Them" };

/** 2nd half: we score a TD and the automatic 1 from a hole (score logged as adjustments). */
function afterOurTry(score = { team: 0, opponent: 14 }): GameState {
  let g = endHalf(makeGameState({ firstPossession: "team" }), "team");
  if (score.team) g = adjustScore(g, "team", score.team);
  if (score.opponent) g = adjustScore(g, "opponent", score.opponent);
  g = addPlay(g, td);
  return recordPointAfter(g, { type: 1, success: true });
}

const field = (g: GameState) => [g.possession, g.down, g.lineOfScrimmage, g.firstDownTarget, g.yardsToGo];
const last = (g: GameState) => g.plays[g.plays.length - 1];

describe("onside play (WIAA: untimed, one play from the 5, must reach midfield)", () => {
  it("is offered after the try to a trailing or tied scorer in the 2nd half", () => {
    expect(onsideAvailable(afterOurTry())).toBe(true); // 7-14
    expect(onsideAvailable(afterOurTry({ team: 7, opponent: 14 }))).toBe(true); // 14-14
  });

  it("isn't offered to the leader, in the 1st half, or once play goes on", () => {
    expect(onsideAvailable(afterOurTry({ team: 14, opponent: 0 }))).toBe(false);
    let first = adjustScore(makeGameState(), "opponent", 14);
    first = recordPointAfter(addPlay(first, td), { type: 1, success: true });
    expect(onsideAvailable(first)).toBe(false);
    expect(onsideAvailable(addPlay(afterOurTry(), { possession: "opponent", playType: "run", yards: 3 }))).toBe(false);
    expect(onsideAvailable(recordOnside(afterOurTry(), "team", { result: "failed" }))).toBe(false);
  });

  it("succeeded: our ball where it was downed, 1st down, new line to gain", () => {
    expect(field(recordOnside(afterOurTry(), "team", { result: "succeeded", spot: 25 }))).toEqual(["team", 1, 25, 33, 8]);
    expect(field(recordOnside(afterOurTry(), "team", { result: "succeeded", spot: 30 }))).toEqual(["team", 1, 30, 33, 3]);
    expect(field(recordOnside(afterOurTry(), "team", { result: "succeeded", spot: 40 }))).toEqual(["team", 1, 40, 50, 10]);
    // Short of midfield isn't a success: clamped to midfield.
    expect(field(recordOnside(afterOurTry(), "team", { result: "succeeded", spot: 20 }))).toEqual(["team", 1, 25, 33, 8]);
    expect(describeResult(last(recordOnside(afterOurTry(), "team", { result: "succeeded", spot: 30 })), names)).toBe(
      "Us succeeded: ball on the 30, 1st down",
    );
  });

  it("succeeded for a touchdown: 6 points and the try comes next", () => {
    const g = recordOnside(afterOurTry(), "team", { result: "succeeded", spot: 25, touchdown: true });
    expect(g.score).toEqual({ team: 13, opponent: 14 });
    expect(awaitingPointAfter(g)).toBe(true);
    expect(g.possession).toBe("team");
    const tied = recordPointAfter(g, { type: 1, success: true });
    expect(tied.score).toEqual({ team: 14, opponent: 14 });
    expect(onsideAvailable(tied)).toBe(true); // still tied: they could go again
  });

  it("failed: their ball at midfield, 1st down", () => {
    const g = recordOnside(afterOurTry(), "team", { result: "failed" });
    expect(field(g)).toEqual(["opponent", 1, 25, 33, 8]);
    expect(describeResult(last(g), names)).toBe("Us failed: Them ball at midfield");
  });

  it("intercepted: their ball where it's downed", () => {
    let g = recordOnside(afterOurTry(), "team", { result: "intercepted" });
    expect(g.awaitingInterceptionInfo).toBe(true);
    g = handleInterceptionDetails(g, false, 12);
    expect(field(g)).toEqual(["opponent", 1, 12, 17, 5]);
    expect(last(g).returnSpot).toBe(12);
    expect(describeResult(last(g), names)).toBe("Us intercepted: Them ball at its 12");
    expect(field(rebuildGame(g))).toEqual(field(g));
  });

  it("intercepted and returned for a touchdown: 6 for them, their try next", () => {
    let g = recordOnside(afterOurTry(), "team", { result: "intercepted" });
    g = handleInterceptionDetails(g, true, 0);
    expect(g.score).toEqual({ team: 7, opponent: 20 });
    expect(awaitingPointAfter(g)).toBe(true);
    expect(g.possession).toBe("opponent");
    expect(rebuildGame(g).score).toEqual(g.score);
  });

  it("works for the opponent too", () => {
    let g = adjustScore(endHalf(makeGameState(), "opponent"), "team", 14);
    g = addPlay(g, { possession: "opponent", playType: "run", yards: 45, touchdown: true });
    g = recordPointAfter(g, { type: 1, success: true });
    expect(onsideAvailable(g)).toBe(true);
    expect(field(recordOnside(g, "opponent", { result: "failed" }))).toEqual(["team", 1, 25, 33, 8]);
    expect(field(recordOnside(g, "opponent", { result: "succeeded", spot: 28 }))).toEqual(["opponent", 1, 28, 33, 5]);
  });

  it("is undone and replayed exactly", () => {
    const start = afterOurTry();
    for (const outcome of [
      { result: "failed" as const },
      { result: "succeeded" as const, spot: 31 },
      { result: "succeeded" as const, spot: 25, touchdown: true },
    ]) {
      const g = recordOnside(start, "team", outcome);
      expect(field(undoLastPlay(g))).toEqual(field(start));
      expect(undoLastPlay(g).score).toEqual(start.score);
      const r = rebuildGame(g);
      expect([field(r), r.score]).toEqual([field(g), g.score]);
    }
  });
});
