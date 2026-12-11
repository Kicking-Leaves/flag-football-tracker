import { describe, expect, it } from "vitest";
import { addPlay, rebuildGame, recordPenalty } from "../game-engine";
import type { PlayData, PlayPenalty } from "../types";
import { makeGameState, PLAYER_QB, PLAYER_RB, PLAYER_WR } from "./helpers";

// 2nd & 8 from the 9, line to gain at the 17.
const start = () => makeGameState({ down: 2, yardsToGo: 8, lineOfScrimmage: 9, firstDownTarget: 17 });
const run = (yards: number, extra: Partial<PlayData> = {}): PlayData => ({
  possession: "team",
  playType: "run",
  yards,
  rusher: PLAYER_RB.id,
  ...extra,
});
const foul = (p: Partial<PlayPenalty>): PlayPenalty => ({
  result: "accepted",
  enforcement: "previous_spot",
  onOffense: true,
  yards: 5,
  ...p,
});

describe("penalty on a play", () => {
  it("previous spot: wipes out the play and replays the down", () => {
    const g = addPlay(start(), run(6, { playPenalty: foul({ penaltyCode: "off_holding" }) }));
    expect(g.playerStats[PLAYER_RB.id].offense.rushingYards).toBe(0);
    expect(g.playerStats[PLAYER_RB.id].offense.rushAttempts).toBe(0);
    expect(g.stats.offense.rushAttempts).toBe(0);
    // 5 yards from the 9 is more than half the distance (4): back to the 5.
    expect(g.lineOfScrimmage).toBe(5);
    expect(g.down).toBe(2);
    expect(g.yardsToGo).toBe(12);
    const row = g.plays[0];
    expect(row.yards).toBe(0);
    expect(row.playPenalty?.logged?.yards).toBe(6);
  });

  it("spot foul with loss of down: counts the run to the spot", () => {
    // Flag guarding at the 13 on a run that got to the 15.
    const g = addPlay(
      start(),
      run(6, { playPenalty: foul({ enforcement: "spot", spot: 13, lossOfDown: true, penaltyCode: "off_flag_guarding" }) }),
    );
    expect(g.playerStats[PLAYER_RB.id].offense.rushingYards).toBe(4);
    expect(g.playerStats[PLAYER_RB.id].offense.rushAttempts).toBe(1);
    expect(g.lineOfScrimmage).toBe(8);
    expect(g.down).toBe(3);
    expect(g.yardsToGo).toBe(9);
  });

  it("spot foul cancels a touchdown after the foul", () => {
    const s = makeGameState({ down: 1, yardsToGo: 5, lineOfScrimmage: 40, firstDownTarget: 45 });
    const g = addPlay(s, run(10, { touchdown: true, playPenalty: foul({ enforcement: "spot", spot: 44, lossOfDown: true }) }));
    expect(g.score.team).toBe(0);
    expect(g.playerStats[PLAYER_RB.id].offense.touchdowns).toBe(0);
    expect(g.playerStats[PLAYER_RB.id].offense.rushingYards).toBe(4);
    expect(g.plays[0].touchdown).toBe(false);
    expect(g.plays[0].playPenalty?.logged?.touchdown).toBe(true);
    expect(g.lineOfScrimmage).toBe(39);
    expect(g.down).toBe(2);
  });

  it("end of run: defensive foul adds to the whole run", () => {
    const g = addPlay(start(), run(6, { playPenalty: foul({ onOffense: false, enforcement: "end_of_run" }) }));
    expect(g.playerStats[PLAYER_RB.id].offense.rushingYards).toBe(6);
    // 15 + 5 = 20, past the 17: first down.
    expect(g.lineOfScrimmage).toBe(20);
    expect(g.down).toBe(1);
  });

  it("end of run short of the line to gain replays the down", () => {
    const g = addPlay(start(), run(1, { playPenalty: foul({ onOffense: false, enforcement: "end_of_run" }) }));
    expect(g.lineOfScrimmage).toBe(15);
    expect(g.down).toBe(2);
  });

  it("declined: the play stands", () => {
    const g = addPlay(start(), run(6, { playPenalty: foul({ result: "declined" }) }));
    expect(g.playerStats[PLAYER_RB.id].offense.rushingYards).toBe(6);
    expect(g.lineOfScrimmage).toBe(15);
    expect(g.down).toBe(3);
    expect(g.plays[0].playPenalty?.result).toBe("declined");
  });

  it("offsetting: no play, same down and spot", () => {
    const g = addPlay(
      start(),
      { possession: "team", playType: "pass", yards: 9, complete: true, passer: PLAYER_QB.id, receiver: PLAYER_WR.id, playPenalty: foul({ result: "offsetting" }) },
    );
    expect(g.playerStats[PLAYER_QB.id].offense.passAttempts).toBe(0);
    expect(g.playerStats[PLAYER_WR.id].offense.receptions).toBe(0);
    expect(g.lineOfScrimmage).toBe(9);
    expect(g.down).toBe(2);
  });

  it("loss of down on 4th turns the ball over at the spot", () => {
    const s = makeGameState({ down: 4, yardsToGo: 8, lineOfScrimmage: 20, firstDownTarget: 28 });
    const g = addPlay(s, run(3, { playPenalty: foul({ enforcement: "spot", spot: 22, lossOfDown: true }) }));
    expect(g.possession).toBe("opponent");
    expect(g.lineOfScrimmage).toBe(33);
    expect(g.down).toBe(1);
  });

  it("a wiped-out interception isn't a turnover", () => {
    const g = addPlay(start(), {
      possession: "team",
      playType: "pass",
      yards: 0,
      interception: true,
      passer: PLAYER_QB.id,
      playPenalty: foul({ onOffense: false, automaticFirstDown: true }),
    });
    expect(g.awaitingInterceptionInfo).toBeFalsy();
    expect(g.possession).toBe("team");
    expect(g.down).toBe(1);
    expect(g.lineOfScrimmage).toBe(14);
  });

  it("rebuilds the same, and an edit back to declined restores the logged play", () => {
    // Rebuilds start from the opening snap: 1st & 12 at the 5.
    const g = addPlay(makeGameState(), run(6, { playPenalty: foul({ enforcement: "spot", spot: 9, lossOfDown: true }) }));
    const again = rebuildGame(g, g.plays);
    expect(again.lineOfScrimmage).toBe(g.lineOfScrimmage);
    expect(again.down).toBe(2);
    expect(again.playerStats[PLAYER_RB.id].offense.rushingYards).toBe(4);
    expect(again.plays[0].playPenalty?.logged?.yards).toBe(6);

    const row = again.plays[0];
    const declined = rebuildGame(again, [{ ...row, playPenalty: { ...row.playPenalty!, result: "declined" } }]);
    expect(declined.playerStats[PLAYER_RB.id].offense.rushingYards).toBe(6);
    expect(declined.plays[0].yards).toBe(6);
    expect(declined.plays[0].playPenalty?.logged).toBeUndefined();
  });

  it("dead-ball penalties keep when they happened", () => {
    const g = recordPenalty(start(), { yards: 5, onOffense: true, lossOfDown: false, timing: "before_snap" });
    expect(g.plays[0].penaltyTiming).toBe("before_snap");
    expect(rebuildGame(g).plays[0].penaltyTiming).toBe("before_snap");
  });
});

describe("wiped-out interception", () => {
  it("keeps its return spot for when the penalty is declined later", async () => {
    const { handleInterceptionDetails } = await import("../game-engine");
    let g = addPlay(makeGameState(), { possession: "team", playType: "pass", yards: 0, interception: true, passer: PLAYER_QB.id });
    g = handleInterceptionDetails(g, false, 20);
    const row = g.plays[0];
    const flagged = rebuildGame(g, [{ ...row, playPenalty: foul({ onOffense: false, automaticFirstDown: true }) }]);
    expect(flagged.possession).toBe("team");
    expect(flagged.plays[0].playPenalty?.logged?.returnSpot).toBe(20);
    const r2 = flagged.plays[0];
    const declined = rebuildGame(flagged, [{ ...r2, playPenalty: { ...r2.playPenalty!, result: "declined" } }]);
    expect(declined.possession).toBe("opponent");
    expect(declined.lineOfScrimmage).toBe(20);
  });
});
