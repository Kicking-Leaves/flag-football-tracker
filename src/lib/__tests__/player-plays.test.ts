import { describe, expect, it } from "vitest";
import { addPlay, endHalf, markGameCompleted, rebuildGame } from "../game-engine";
import { playResults, playerPlays, rolesOnPlay } from "../player-plays";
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

  it("follows edits: changing who caught a pass moves the stats and the play", () => {
    const roster = [
      { id: "qb", name: "Q", number: "1" },
      { id: "wr", name: "W", number: "2" },
      { id: "te", name: "T", number: "3" },
    ];
    let g = makeGameState({ possession: "team", roster });
    g = addPlay(g, { possession: "team", playType: "pass", yards: 9, complete: true, passer: "qb", receiver: "wr" });
    g = markGameCompleted(g);
    expect(g.playerStats.wr.offense.receptions).toBe(1);

    // Edit the logged play after the game (play-by-play edit → rebuild).
    const edited = g.plays.map((e) => (e.receiver === "wr" ? { ...e, receiver: "te" } : e));
    const after = rebuildGame(g, edited);
    expect(after.completed).toBe(true);
    expect(after.playerStats.wr.offense.receptions).toBe(0);
    expect(after.playerStats.te.offense.receptions).toBe(1);
    expect(after.playerStats.te.offense.receivingYards).toBe(9);
    expect(after.playerStats.qb.offense.completions).toBe(1);
    expect(playerPlays(after, "wr")).toEqual([]);
    expect(playerPlays(after, "te").map((p) => p.roles)).toEqual([["Caught it"]]);
  });

  it("tags what happened, from the player's side, for the result filters", () => {
    const td = { ...base, playType: "pass", passer: "qb", receiver: "wr", complete: true, yards: 25, touchdown: true, firstDown: true } as Play;
    expect(playResults(td, "wr")).toEqual(["td", "first-down", "big", "catch"]);
    expect(playResults(td, "qb")).toEqual(["td", "first-down", "big"]);
    expect(playResults({ ...base, playType: "pass", passer: "qb", receiver: "wr" }, "wr")).toEqual(["incomplete"]);
    const pick = { ...base, playType: "pass", passer: "qb", defender: "cb", interception: true, interceptionReturnTD: true } as Play;
    expect(playResults(pick, "cb")).toEqual(["td", "int"]);
    expect(playResults(pick, "qb")).toEqual(["int"]);
    const tfl = { ...base, playType: "run", rusher: "rb", defender: "lb", defender2: "s", flagPull: true, yards: -3 } as Play;
    expect(playResults(tfl, "s")).toEqual(["tfl", "flag-pull"]);
    expect(playResults(tfl, "rb")).toEqual([]);
    expect(playResults({ ...base, playType: "pass", passer: "qb", defender: "de", sack: true, yards: -4 } as Play, "de")).toEqual(["sack"]);
    expect(playResults({ ...base, playType: "pass", passer: "qb", receiver: "wr", defender: "cb", passDeflection: true }, "cb")).toEqual(["pd"]);
    expect(playResults({ ...base, playType: "run", rusher: "rb", fumble: "lost", yards: 2 }, "rb")).toEqual(["fumble"]);
  });
});
