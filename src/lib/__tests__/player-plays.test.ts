import { describe, expect, it } from "vitest";
import { addPlay, endHalf } from "../game-engine";
import { playerPlays, rolesOnPlay } from "../player-plays";
import type { Play } from "../types";
import { makeGameState } from "./helpers";

const base = { id: 1, yards: 0, down: 1, yardsToGo: 12, lineOfScrimmage: 5 } as Play;

describe("plays a player was in", () => {
  it("names what the player did", () => {
    expect(rolesOnPlay({ ...base, playType: "pass", passer: "qb", receiver: "wr", complete: true }, "wr")).toEqual(["Caught it"]);
    expect(rolesOnPlay({ ...base, playType: "pass", passer: "qb" }, "qb")).toEqual(["Threw it"]);
    expect(rolesOnPlay({ ...base, playType: "run", rusher: "rb" }, "rb")).toEqual(["Ran it"]);
    expect(rolesOnPlay({ ...base, playType: "run", defender: "lb", flagPull: true }, "lb")).toEqual(["Flag pull"]);
    expect(
      rolesOnPlay({ ...base, playType: "run", defender: "lb", defender2: "s", flagPull: true }, "s"),
    ).toEqual(["Shared flag pull"]);
    expect(rolesOnPlay({ ...base, playType: "pass", defender: "cb", interception: true }, "cb")).toEqual(["Interception"]);
    expect(rolesOnPlay({ ...base, playType: "run", rusher: "rb" }, "wr")).toEqual([]);
  });

  it("lists the player's plays numbered like the film page, skipping markers", () => {
    let g = makeGameState({ possession: "team" });
    g = addPlay(g, { possession: "team", playType: "run", yards: 4, rusher: "rb" });
    g = addPlay(g, { possession: "team", playType: "pass", yards: 8, complete: true, passer: "qb", receiver: "wr" });
    g = endHalf(g, "opponent");
    g = addPlay(g, { possession: "opponent", playType: "run", yards: 2, defender: "wr", flagPull: true });

    const plays = playerPlays(g, "wr");
    expect(plays.map((p) => p.label)).toEqual(["Play 2 (2nd & 8)", "Play 3 (1st & 12)"]);
    expect(plays[0].roles).toEqual(["Caught it"]);
    expect(plays[0].description).toContain("+8 yds");
    expect(plays[1].roles).toEqual(["Flag pull"]);
    expect(plays.every((p) => p.timed)).toBe(true);
    expect(playerPlays(g, "nobody")).toEqual([]);
  });
});
