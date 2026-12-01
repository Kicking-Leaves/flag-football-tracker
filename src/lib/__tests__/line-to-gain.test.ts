import { describe, expect, it } from "vitest";
import { addPlay } from "../game-engine";
import { reachToConfirm, shortYards } from "../line-to-gain";
import { makeGameState } from "./helpers";

const base = { yardsToGo: 12, lineOfScrimmage: 5, noSpot: false, touchdownPicked: false, firstDownPicked: false };

describe("confirming a gain that reaches the line", () => {
  it("asks when the gain lands exactly on the line to gain", () => {
    expect(reachToConfirm({ ...base, yards: 12 })).toBe("firstDown");
  });
  it("doesn't ask past the line, short of it, or once 1st Down is picked", () => {
    expect(reachToConfirm({ ...base, yards: 13 })).toBeNull();
    expect(reachToConfirm({ ...base, yards: 11 })).toBeNull();
    expect(reachToConfirm({ ...base, yards: 12, firstDownPicked: true })).toBeNull();
  });
  it("asks about a touchdown when the gain reaches the goal line without one picked", () => {
    expect(reachToConfirm({ ...base, lineOfScrimmage: 40, yardsToGo: 10, yards: 10 })).toBe("touchdown");
    expect(reachToConfirm({ ...base, lineOfScrimmage: 40, yardsToGo: 10, yards: 14 })).toBe("touchdown");
    expect(reachToConfirm({ ...base, lineOfScrimmage: 40, yardsToGo: 10, yards: 10, touchdownPicked: true })).toBeNull();
  });
  it("never asks for plays without a spot", () => {
    expect(reachToConfirm({ ...base, yards: 12, noSpot: true })).toBeNull();
    expect(reachToConfirm({ ...base, yards: 0 })).toBeNull();
  });
  it("short spots the ball a yard back, so it's 2nd & 1 (or 1 to go at the goal)", () => {
    expect(shortYards("firstDown", 12, 5)).toBe(11);
    expect(shortYards("touchdown", 14, 40)).toBe(9);
    const g = addPlay(makeGameState({ possession: "team", down: 1, yardsToGo: 12, lineOfScrimmage: 5, firstDownTarget: 17 }), {
      possession: "team", playType: "run", yards: shortYards("firstDown", 12, 5), firstDown: false,
    });
    expect([g.down, g.yardsToGo, g.lineOfScrimmage]).toEqual([2, 1, 16]);
  });
});
