import { describe, expect, it } from "vitest";
import { addPlay, rebuildGame } from "../game-engine";
import type { PlayData } from "../types";
import { makeGameState, PLAYER_QB, PLAYER_WR } from "./helpers";

// An interception logged with "complete" still on (the old scoring screen
// allowed both) must not count as a completion or a catch.
const pickedOff: PlayData = {
  possession: "team",
  playType: "pass",
  yards: 0,
  complete: true,
  interception: true,
  passer: PLAYER_QB.id,
  receiver: PLAYER_WR.id,
};

describe("an intercepted pass is never a completion", () => {
  it("addPlay logs it incomplete with no receiver", () => {
    const g = addPlay(makeGameState(), pickedOff);
    const p = g.plays[g.plays.length - 1];
    expect(p.complete).toBe(false);
    expect(p.receiver).toBeNull();
    expect(g.stats.offense.completions).toBe(0);
    expect(g.stats.offense.passAttempts).toBe(1);
    const qb = g.playerStats[PLAYER_QB.id].offense;
    expect([qb.passAttempts, qb.completions, qb.incompletions, qb.interceptions]).toEqual([1, 0, 1, 1]);
    expect(g.playerStats[PLAYER_WR.id].offense.receptions).toBe(0);
  });

  it("rebuilding an old game with such a play corrects the stats", () => {
    // A stored log from before the fix: the play itself says complete.
    const old = makeGameState({ plays: [{ id: "x", ...pickedOff, down: 1, yardsToGo: 12, lineOfScrimmage: 5, firstDownTarget: 17, half: 1 } as never] });
    const g = rebuildGame(old);
    expect(g.playerStats[PLAYER_QB.id].offense.completions).toBe(0);
    expect(g.playerStats[PLAYER_WR.id].offense.receptions).toBe(0);
  });
});
