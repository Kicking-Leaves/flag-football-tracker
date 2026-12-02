import { describe, expect, it } from "vitest";
import { addPlay, isMarker, rebuildGame, setSpot, undoLastPlay } from "../game-engine";
import { describePlayType, describeResult } from "../csv";
import { scorebugFromGameState } from "../scorebug";
import { makeGameState } from "./helpers";

const start = () => makeGameState({ possession: "team", down: 1, yardsToGo: 12, lineOfScrimmage: 5, firstDownTarget: 17 });

describe("setting the ball, down and spot by hand", () => {
  it("sets the field state and logs a marker", () => {
    const g = setSpot(start(), { possession: "opponent", down: 3, lineOfScrimmage: 21, firstDownTarget: 33 });
    expect(g.possession).toBe("opponent");
    expect(g.down).toBe(3);
    expect(g.lineOfScrimmage).toBe(21);
    expect(g.firstDownTarget).toBe(33);
    expect(g.yardsToGo).toBe(12);
    const last = g.plays[g.plays.length - 1];
    expect(last.playType).toBe("spot_adjustment");
    expect(isMarker(last)).toBe(true);
    expect(scorebugFromGameState(g, "W", "R").primaryLabel).toBe("3rd & 12");
  });

  it("defaults the line to gain to the next one past the ball", () => {
    expect(setSpot(start(), { possession: "team", down: 2, lineOfScrimmage: 20 }).firstDownTarget).toBe(33);
    // A target behind the ball isn't one.
    expect(setSpot(start(), { possession: "team", down: 2, lineOfScrimmage: 40, firstDownTarget: 33 }).firstDownTarget).toBe(50);
  });

  it("clamps the down and spot", () => {
    const g = setSpot(start(), { possession: "team", down: 7, lineOfScrimmage: 80 });
    expect(g.down).toBe(4);
    expect(g.lineOfScrimmage).toBe(49);
    expect(g.yardsToGo).toBe(1);
  });

  it("is the starting point for the next play", () => {
    const g = addPlay(setSpot(start(), { possession: "team", down: 2, lineOfScrimmage: 12, firstDownTarget: 17 }), {
      possession: "team",
      playType: "run",
      yards: 3,
    });
    expect(g.down).toBe(3);
    expect(g.lineOfScrimmage).toBe(15);
    expect(g.yardsToGo).toBe(2);
  });

  it("undoes, and survives a rebuild of the log", () => {
    const before = addPlay(start(), { possession: "team", playType: "run", yards: 4 });
    const set = setSpot(before, { possession: "team", down: 4, lineOfScrimmage: 30, firstDownTarget: 33 });
    const after = addPlay(set, { possession: "team", playType: "run", yards: 1 });

    const undone = undoLastPlay(set);
    expect(undone.down).toBe(before.down);
    expect(undone.lineOfScrimmage).toBe(before.lineOfScrimmage);

    const rebuilt = rebuildGame(after, after.plays);
    expect(rebuilt.down).toBe(after.down);
    // 4th down at 30, +1 → turnover on downs at 31: the opponent starts at its 19.
    expect(rebuilt.possession).toBe("opponent");
    expect(rebuilt.lineOfScrimmage).toBe(19);
    expect(rebuilt.yardsToGo).toBe(14);
    expect(rebuilt.plays.map((p) => p.id)).toEqual(after.plays.map((p) => p.id));
  });

  it("describes itself in the play-by-play and CSV", () => {
    const g = setSpot(start(), { possession: "team", down: 2, lineOfScrimmage: 40 });
    const e = g.plays[g.plays.length - 1];
    expect(describePlayType(e)).toBe("Spot change");
    expect(describeResult(e, { team: "W", opponent: "R" })).toBe("W ball, 2nd & goal, ball on 40");
  });
});
