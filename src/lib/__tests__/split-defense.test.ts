import { describe, it, expect } from "vitest";
import { addPlay, flagPullCredits, rebuildGame } from "../game-engine";
import { gameSackStats, playerStatsWithDerived } from "../derived-stats";
import { makeGameState, PLAYER_DB, PLAYER_RB } from "./helpers";

const opp = (yards: number, opts: Record<string, unknown> = {}) => ({
  possession: "opponent" as const,
  playType: "run" as const,
  yards,
  ...opts,
});

describe("shared flag pulls and sacks", () => {
  it("splits a flag pull and tackle for loss half each; the team counts one", () => {
    const g = addPlay(
      makeGameState({ possession: "opponent" }),
      opp(-2, { flagPull: true, defender: PLAYER_DB.id, defender2: PLAYER_RB.id }),
    );
    expect(g.stats.defense.flagPulls).toBe(1);
    for (const id of [PLAYER_DB.id, PLAYER_RB.id]) {
      expect(g.playerStats[id].defense.flagPulls).toBe(0.5);
      expect(g.playerStats[id].defense.tacklesForLoss).toBe(0.5);
    }
  });

  it("adds halves up across plays", () => {
    let g = makeGameState({ possession: "opponent" });
    g = addPlay(g, opp(3, { flagPull: true, defender: PLAYER_DB.id, defender2: PLAYER_RB.id }));
    g = addPlay(g, opp(2, { flagPull: true, defender: PLAYER_DB.id }));
    expect(g.playerStats[PLAYER_DB.id].defense.flagPulls).toBe(1.5);
    expect(g.playerStats[PLAYER_RB.id].defense.flagPulls).toBe(0.5);
    expect(g.stats.defense.flagPulls).toBe(2);
  });

  it("splits a player sack in the derived sack stats", () => {
    const g = addPlay(makeGameState({ possession: "opponent" }), {
      possession: "opponent",
      playType: "pass",
      yards: -4,
      sack: true,
      sackType: "player",
      flagPull: true,
      defender: PLAYER_DB.id,
      defender2: PLAYER_RB.id,
    });
    const { team, byPlayer } = gameSackStats(g);
    expect(team.playerSacks).toBe(1);
    expect(byPlayer).toEqual({ [PLAYER_DB.id]: 0.5, [PLAYER_RB.id]: 0.5 });
    const stats = playerStatsWithDerived(g);
    expect(stats[PLAYER_DB.id].defense.sacks).toBe(0.5);
    expect(stats[PLAYER_RB.id].defense.flagPulls).toBe(0.5);
  });

  it("drops a second defender that can't share credit", () => {
    const base = makeGameState({ possession: "opponent" });
    // No flag pull (an interception): the 2nd defender is cleared.
    const int = addPlay(base, {
      possession: "opponent",
      playType: "pass",
      yards: 0,
      complete: false,
      interception: true,
      defender: PLAYER_DB.id,
      defender2: PLAYER_RB.id,
    });
    expect(int.plays[0].defender2).toBeUndefined();
    expect(int.playerStats[PLAYER_DB.id].defense.interceptions).toBe(1);
    // The same player twice is one defender with full credit.
    const same = addPlay(base, opp(3, { flagPull: true, defender: PLAYER_DB.id, defender2: PLAYER_DB.id }));
    expect(same.plays[0].defender2).toBeUndefined();
    expect(same.playerStats[PLAYER_DB.id].defense.flagPulls).toBe(1);
  });

  it("keeps the split when the game is rebuilt from its log", () => {
    const g = addPlay(
      makeGameState({ possession: "opponent" }),
      opp(-1, { flagPull: true, defender: PLAYER_DB.id, defender2: PLAYER_RB.id }),
    );
    const rebuilt = rebuildGame(g, g.plays);
    expect(rebuilt.plays[0].defender2).toBe(PLAYER_RB.id);
    expect(rebuilt.playerStats[PLAYER_RB.id].defense.flagPulls).toBe(0.5);
  });

  it("flagPullCredits", () => {
    expect(flagPullCredits({ defender: null })).toEqual([]);
    expect(flagPullCredits({ defender: "a" })).toEqual([["a", 1]]);
    expect(flagPullCredits({ defender: "a", defender2: "b" })).toEqual([["a", 0.5], ["b", 0.5]]);
  });
});
