import { describe, expect, it } from "vitest";
import { addPlay, adjustScore, endHalf, onsideAvailable, rebuildGame, recordOnside, recordPointAfter, undoLastPlay } from "../game-engine";
import { describeResult } from "../csv";
import type { GameState, PlayData } from "../types";
import { makeGameState, PLAYER_QB, PLAYER_WR } from "./helpers";

const td: PlayData = { possession: "team", playType: "pass", yards: 45, complete: true, touchdown: true, passer: PLAYER_QB.id, receiver: PLAYER_WR.id };

/** 2nd half: we score a TD and the automatic 1 from a 7-14 hole (score logged as adjustments). */
function afterOurTry(score = { team: 0, opponent: 14 }): GameState {
  let g = endHalf(makeGameState({ firstPossession: "team" }), "team");
  if (score.team) g = adjustScore(g, "team", score.team);
  if (score.opponent) g = adjustScore(g, "opponent", score.opponent);
  g = addPlay(g, td);
  return recordPointAfter(g, { type: 1, success: true });
}

const field = (g: GameState) => [g.possession, g.down, g.lineOfScrimmage, g.firstDownTarget, g.yardsToGo];

describe("onside play (untimed: succeeded or failed)", () => {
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
    expect(onsideAvailable(recordOnside(afterOurTry(), "team", false))).toBe(false);
  });

  it("succeeded: our ball at midfield, 1st down", () => {
    expect(field(recordOnside(afterOurTry(), "team", true))).toEqual(["team", 1, 25, 33, 8]);
  });

  it("failed: their ball at midfield, 1st down", () => {
    expect(field(recordOnside(afterOurTry(), "team", false))).toEqual(["opponent", 1, 25, 33, 8]);
  });

  it("works for the opponent too", () => {
    let g = adjustScore(endHalf(makeGameState(), "opponent"), "team", 14);
    g = addPlay(g, { possession: "opponent", playType: "run", yards: 45, touchdown: true });
    g = recordPointAfter(g, { type: 1, success: true });
    expect(onsideAvailable(g)).toBe(true);
    expect(field(recordOnside(g, "opponent", false))).toEqual(["team", 1, 25, 33, 8]);
    expect(field(recordOnside(g, "opponent", true))).toEqual(["opponent", 1, 25, 33, 8]);
  });

  it("doesn't change the score", () => {
    const g = afterOurTry();
    expect(recordOnside(g, "team", true).score).toEqual(g.score);
  });

  it("is logged, described, undone and replayed", () => {
    const start = afterOurTry();
    const g = recordOnside(start, "team", false);
    const entry = g.plays[g.plays.length - 1];
    expect([entry.playType, entry.possession, entry.success]).toEqual(["onside", "team", false]);
    expect(describeResult(entry, { team: "Us", opponent: "Them" })).toBe("Us failed: Them ball at midfield");
    expect(field(undoLastPlay(g))).toEqual(field(start));
    expect(field(rebuildGame(g))).toEqual(field(g));
    const ok = recordOnside(start, "team", true);
    expect(field(rebuildGame(ok))).toEqual(field(ok));
  });
});
