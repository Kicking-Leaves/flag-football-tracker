import { describe, expect, it } from "vitest";
import { addPlay, makeInitialGameState, secondHalfReceiver } from "../game-engine";
import type { GameState } from "../types";

describe("who gets the ball to start the 2nd half", () => {
  it("is whoever didn't start the game with it, even after possession changes", () => {
    let g = makeInitialGameState([], "team");
    expect(secondHalfReceiver(g)).toBe("opponent");
    g = addPlay(g, { possession: "team", playType: "punt", yards: 20 });
    expect(g.possession).toBe("opponent");
    expect(secondHalfReceiver(g)).toBe("opponent");
    expect(secondHalfReceiver(makeInitialGameState([], "opponent"))).toBe("team");
  });

  it("falls back to the first snap's offense on older games", () => {
    let g = makeInitialGameState([], "opponent");
    g = addPlay(g, { possession: "opponent", playType: "run", yards: 3 });
    const old = { ...g, firstPossession: undefined, possession: "team" } as GameState;
    expect(secondHalfReceiver(old)).toBe("team");
  });
});
