import { describe, expect, it } from "vitest";
import {
  addPlay,
  adjustScore,
  endHalf,
  handleInterceptionDetails,
  onsideAvailable,
  rebuildGame,
  recordPenalty,
  recordPointAfter,
  startOnside,
  undoLastPlay,
} from "../game-engine";
import type { GameState, PlayData } from "../types";
import { makeGameState, PLAYER_QB, PLAYER_WR } from "./helpers";

const pass = (yards: number, o: Partial<PlayData> = {}): PlayData => ({
  possession: "team",
  playType: "pass",
  yards,
  complete: true,
  passer: PLAYER_QB.id,
  receiver: PLAYER_WR.id,
  ...o,
});

/** 2nd half, we're down 7-14, we score a TD and kick the 1: 13-14 with the try logged. */
function afterOurTry(score = { team: 7, opponent: 14 }): GameState {
  let g = endHalf(makeGameState({ firstPossession: "team" }), "team");
  if (score.team) g = adjustScore(g, "team", score.team);
  if (score.opponent) g = adjustScore(g, "opponent", score.opponent);
  g = addPlay(g, pass(45, { touchdown: true }));
  return recordPointAfter(g, { type: 1, success: true });
}

describe("onside play", () => {
  it("is offered after the try to a trailing or tied scorer in the 2nd half", () => {
    expect(onsideAvailable(afterOurTry())).toBe(true); // 14-14 after the 1: tied
    expect(onsideAvailable(afterOurTry({ team: 0, opponent: 14 }))).toBe(true); // 7-14: trailing
  });

  it("isn't offered to the leader, in the 1st half, or once play goes on", () => {
    expect(onsideAvailable(afterOurTry({ team: 14, opponent: 0 }))).toBe(false);
    let first = addPlay(makeGameState({ score: { team: 0, opponent: 14 } }), pass(45, { touchdown: true }));
    first = recordPointAfter(first, { type: 1, success: true });
    expect(onsideAvailable(first)).toBe(false);
    const later = addPlay(afterOurTry(), { possession: "opponent", playType: "run", yards: 3 });
    expect(onsideAvailable(later)).toBe(false);
  });

  it("starts as our 4th down at our 5 with midfield to gain", () => {
    const g = startOnside(afterOurTry(), "team");
    expect([g.possession, g.down, g.lineOfScrimmage, g.firstDownTarget, g.yardsToGo, g.onside]).toEqual(["team", 4, 5, 25, 20, true]);
    expect(onsideAvailable(g)).toBe(false);
  });

  it("reaching midfield keeps the ball with a new line to gain", () => {
    const g = addPlay(startOnside(afterOurTry(), "team"), pass(22));
    expect([g.possession, g.down, g.lineOfScrimmage, g.firstDownTarget, g.onside]).toEqual(["team", 1, 27, 33, undefined]);
    expect(g.plays[g.plays.length - 1].onside).toBe(true);
  });

  it("short of midfield, they take over at midfield", () => {
    const g = addPlay(startOnside(afterOurTry(), "team"), pass(15));
    expect([g.possession, g.down, g.lineOfScrimmage, g.firstDownTarget, g.yardsToGo, g.onside]).toEqual(["opponent", 1, 25, 33, 8, undefined]);
  });

  it("an incompletion fails too", () => {
    const g = addPlay(startOnside(afterOurTry(), "team"), pass(0, { complete: false, receiver: null }));
    expect([g.possession, g.lineOfScrimmage]).toEqual(["opponent", 25]);
  });

  it("a pick is spotted where it's downed, not at midfield", () => {
    let g = addPlay(startOnside(afterOurTry(), "team"), pass(0, { complete: false, interception: true, receiver: null }));
    g = handleInterceptionDetails(g, false, 12);
    expect([g.possession, g.lineOfScrimmage]).toEqual(["opponent", 12]);
  });

  it("a touchdown on the onside play scores", () => {
    const g = addPlay(startOnside(afterOurTry(), "team"), pass(45, { touchdown: true }));
    expect(g.score.team).toBe(20);
  });

  it("a defensive penalty moves the ball but doesn't convert the down", () => {
    const g = recordPenalty(startOnside(afterOurTry(), "team"), { yards: 10, onOffense: false, lossOfDown: false, automaticFirstDown: true });
    expect([g.possession, g.down, g.lineOfScrimmage, g.firstDownTarget, g.yardsToGo, g.onside]).toEqual(["team", 4, 15, 25, 10, true]);
  });

  it("the opponent can try one too", () => {
    let g = endHalf(makeGameState({ score: { team: 14, opponent: 7 } }), "opponent");
    g = addPlay(g, { possession: "opponent", playType: "run", yards: 45, touchdown: true });
    g = recordPointAfter(g, { type: 1, success: true });
    expect(onsideAvailable(g)).toBe(true);
    g = addPlay(startOnside(g, "opponent"), { possession: "opponent", playType: "run", yards: 10 });
    expect([g.possession, g.lineOfScrimmage]).toEqual(["team", 25]);
  });

  it("undo and rebuilding the log give the same state", () => {
    const start = afterOurTry();
    const onside = startOnside(start, "team");
    expect(undoLastPlay(onside).possession).toBe("opponent");
    expect(undoLastPlay(onside).onside).toBeUndefined();
    const failed = addPlay(onside, pass(10));
    const rebuilt = rebuildGame(failed);
    expect([rebuilt.possession, rebuilt.lineOfScrimmage, rebuilt.score]).toEqual([failed.possession, failed.lineOfScrimmage, failed.score]);
    const pending = rebuildGame(onside);
    expect([pending.possession, pending.down, pending.lineOfScrimmage, pending.onside]).toEqual(["team", 4, 5, true]);
  });
});
