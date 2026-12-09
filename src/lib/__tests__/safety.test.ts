import { describe, expect, it } from "vitest";
import { addPlay } from "../game-engine";
import { makeGameState, PLAYER_DB } from "./helpers";

describe("safeties", () => {
  it("our defense scores 2 when they're downed in their end zone", () => {
    const g = addPlay(makeGameState({ possession: "opponent" }), {
      possession: "opponent",
      playType: "run",
      yards: -5,
      safety: true,
      flagPull: true,
      defender: PLAYER_DB.id,
    });
    expect(g.score).toEqual({ team: 2, opponent: 0 });
    expect(g.playerStats[PLAYER_DB.id].defense.flagPulls).toBe(1);
  });

  it("they score 2 when we're downed in ours", () => {
    const g = addPlay(makeGameState({ possession: "team" }), { possession: "team", playType: "run", yards: -5, safety: true });
    expect(g.score).toEqual({ team: 0, opponent: 2 });
  });
});
