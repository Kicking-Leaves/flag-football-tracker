import { describe, expect, it } from "vitest";
import { addPlay, addRosterPlayer, rebuildGame } from "../game-engine";
import { makeGameState } from "./helpers";

const CALL_UP = { id: "call-up-1", name: "Genesis Hoover", number: "28" };

describe("adding a player mid-game", () => {
  it("lets plays credit a call-up, and the credit survives a rebuild", () => {
    let g = addRosterPlayer(makeGameState({ possession: "team" }), CALL_UP);
    expect(g.roster?.some((p) => p.id === CALL_UP.id)).toBe(true);
    g = addPlay(g, { possession: "team", playType: "run", yards: 8, rusher: CALL_UP.id });
    expect(g.playerStats[CALL_UP.id].offense.rushingYards).toBe(8);
    const rebuilt = rebuildGame(g);
    expect(rebuilt.playerStats[CALL_UP.id].offense.rushingYards).toBe(8);
    expect(rebuilt.playerStats[CALL_UP.id].name).toBe("Genesis Hoover");
  });

  it("doesn't add the same player twice or touch their stats", () => {
    let g = addRosterPlayer(makeGameState({ possession: "team" }), CALL_UP);
    g = addPlay(g, { possession: "team", playType: "run", yards: 5, rusher: CALL_UP.id });
    const again = addRosterPlayer(g, CALL_UP);
    expect(again).toBe(g);
  });
});
