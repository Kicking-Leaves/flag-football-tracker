import { describe, expect, it } from "vitest";
import { addPlay, handleInterceptionDetails, makeEmptyPlayerStats, recordPointAfter } from "../game-engine";
import { addPlayerStats, gameTouchdownStats, playerStatsWithDerived } from "../derived-stats";
import { computePlayerSeasonStats, computeSeasonStats } from "../db";
import { passingRows, receivingRows, rushingRows } from "@/components/game/StatsTable";
import type { Game, GameState, PlayData } from "../types";
import { makeGameState, PLAYER_DB, PLAYER_QB, PLAYER_RB, PLAYER_WR } from "./helpers";

const pass = (yards: number, o: Partial<PlayData> = {}): PlayData => ({
  possession: "team",
  playType: "pass",
  yards,
  complete: true,
  passer: PLAYER_QB.id,
  receiver: PLAYER_WR.id,
  ...o,
});
const run = (yards: number, o: Partial<PlayData> = {}): PlayData => ({
  possession: "team",
  playType: "run",
  yards,
  rusher: PLAYER_RB.id,
  ...o,
});

/** QB throws a TD to WR, RB runs one in, WR throws a TD to RB on a trick play, a 2-pt try, a pick-six. */
function game(): GameState {
  let g = makeGameState({ firstPossession: "team" });
  g = addPlay(g, pass(40, { touchdown: true }));
  g = recordPointAfter(g, { type: 2, success: true, playType: "pass", passer: PLAYER_QB.id, receiver: PLAYER_WR.id });
  g = addPlay(g, { possession: "opponent", playType: "pass", yards: 0, complete: false, interception: true, defender: PLAYER_DB.id });
  g = handleInterceptionDetails(g, true, 0);
  g = recordPointAfter(g, { type: 1, success: true });
  g = addPlay(g, run(35, { touchdown: true }));
  g = recordPointAfter(g, { type: 1, success: true });
  g = addPlay(g, { possession: "opponent", playType: "run", yards: 3 });
  g = addPlay(g, { possession: "opponent", playType: "run", yards: 3 });
  g = addPlay(g, { possession: "opponent", playType: "run", yards: 3 });
  g = addPlay(g, { possession: "opponent", playType: "run", yards: 0 });
  g = addPlay(g, pass(20, { passer: PLAYER_WR.id, receiver: PLAYER_RB.id, touchdown: true }));
  return g;
}

describe("touchdowns by kind", () => {
  it("credits a TD pass to the passer and the catch to the receiver, not both to each", () => {
    const tds = gameTouchdownStats(game());
    expect(tds[PLAYER_QB.id]).toEqual({ passing: 1, rushing: 0, receiving: 0 });
    expect(tds[PLAYER_WR.id]).toEqual({ passing: 1, rushing: 0, receiving: 1 });
    expect(tds[PLAYER_RB.id]).toEqual({ passing: 0, rushing: 1, receiving: 1 });
    // Tries and the pick-six aren't offensive touchdowns.
    expect(tds[PLAYER_DB.id]).toBeUndefined();
  });

  it("adds up to the combined count the engine keeps", () => {
    const g = game();
    const stats = playerStatsWithDerived(g);
    for (const ps of Object.values(stats)) {
      const o = ps.offense;
      expect((o.passingTouchdowns ?? 0) + (o.rushingTouchdowns ?? 0) + (o.receivingTouchdowns ?? 0)).toBe(o.touchdowns);
    }
  });

  it("shows each kind in its own table column", () => {
    const players = Object.entries(playerStatsWithDerived(game())).map(([id, p]) => ({ ...p, id }));
    const tdCol = (rows: unknown[][], name: string) => rows.find((r) => JSON.stringify(r[0]).includes(name))?.slice(-1)[0];
    // Passing: Cmp, Att, Yds, TD, INT — TD is second to last.
    const passTd = (name: string) => passingRows(players).find((r) => JSON.stringify(r[0]).includes(name))?.slice(-2)[0];
    expect(passTd(PLAYER_QB.name)).toBe(1);
    expect(passTd(PLAYER_WR.name)).toBe(1);
    expect(tdCol(receivingRows(players), PLAYER_WR.name)).toBe(1);
    expect(tdCol(receivingRows(players), PLAYER_RB.name)).toBe(1);
    expect(tdCol(rushingRows(players), PLAYER_RB.name)).toBe(1);
  });

  it("carries through season and player totals", () => {
    const g: Game = {
      id: "g1",
      team_id: "t",
      opponent_name: "Opp",
      game_date: "2026-12-01",
      status: "completed",
      result: "win",
      game_data: game(),
    };
    const season = computeSeasonStats([g, { ...g, id: "g2" }]);
    expect(season.playerStats[PLAYER_QB.id].offense.passingTouchdowns).toBe(2);
    expect(season.playerStats[PLAYER_WR.id].offense.receivingTouchdowns).toBe(2);
    const { total } = computePlayerSeasonStats([g], PLAYER_RB.id, PLAYER_RB.name, PLAYER_RB.number);
    expect(total.offense.rushingTouchdowns).toBe(1);
    expect(total.offense.receivingTouchdowns).toBe(1);
    expect(total.offense.passingTouchdowns).toBe(0);
  });

  it("addPlayerStats sums every counter, including ones the total started without", () => {
    const into = makeEmptyPlayerStats("A", "1");
    const from = makeEmptyPlayerStats("A", "1");
    from.offense.passingYards = 12;
    from.offense.passingTouchdowns = 2;
    from.defense.sacks = 0.5;
    addPlayerStats(into, from);
    addPlayerStats(into, from);
    expect(into.offense.passingYards).toBe(24);
    expect(into.offense.passingTouchdowns).toBe(4);
    expect(into.defense.sacks).toBe(1);
  });
});
