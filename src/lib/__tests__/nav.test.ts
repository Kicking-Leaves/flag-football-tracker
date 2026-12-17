import { describe, expect, it } from "vitest";
import { crumbsFor, gameTabs, parseRoute } from "@/lib/nav";
import { gameHighlights, resultLine, todayInWashington } from "@/lib/highlights";
import type { Game } from "@/lib/types";

describe("parseRoute", () => {
  it("reads team, season, game and player pages", () => {
    expect(parseRoute("/teams/t")).toEqual({ teamId: "t", section: "team" });
    expect(parseRoute("/teams/t/roster")).toEqual({ teamId: "t", section: "roster" });
    expect(parseRoute("/teams/t/players/p")).toEqual({ teamId: "t", playerId: "p", section: "player" });
    expect(parseRoute("/teams/t/seasons/s/stats")).toEqual({ teamId: "t", seasonId: "s", section: "season-stats" });
    expect(parseRoute("/teams/t/games/new")).toEqual({ teamId: "t", section: "new-game" });
    expect(parseRoute("/teams/t/games/g")).toEqual({ teamId: "t", gameId: "g", section: "live" });
    expect(parseRoute("/teams/t/games/g/film/watch")).toEqual({ teamId: "t", gameId: "g", section: "watch" });
    expect(parseRoute("/teams/t/games/g/plays/")).toEqual({ teamId: "t", gameId: "g", section: "plays" });
  });

  it("takes the roster's and new game's season from ?season=", () => {
    const q = new URLSearchParams("season=s");
    expect(parseRoute("/teams/t/roster", q)).toEqual({ teamId: "t", seasonId: "s", section: "roster" });
    expect(parseRoute("/teams/t/games/new", q)).toEqual({ teamId: "t", seasonId: "s", section: "new-game" });
    expect(parseRoute("/teams/t/members", q)).toEqual({ teamId: "t", section: "members" });
    expect(
      crumbsFor(parseRoute("/teams/t/roster", q), { team: "JV", season: { id: "s", name: "Winter 2026" } }),
    ).toEqual([
      { label: "JV", href: "/teams/t" },
      { label: "Winter 2026", href: "/teams/t/seasons/s" },
      { label: "Roster" },
    ]);
  });

  it("ignores pages outside teams", () => {
    expect(parseRoute("/")).toEqual({});
    expect(parseRoute("/teams/new")).toEqual({});
    expect(parseRoute("/admin/feedback")).toEqual({});
  });
});

describe("crumbsFor", () => {
  const names = {
    team: "Varsity",
    season: { id: "s", name: "Fall 2026" },
    game: { opponent: "Issaquah", date: "2026-12-16", seasonId: "s" },
    player: "#7 Ava",
  };

  it("walks team › season › game › page, linking all but the last", () => {
    expect(crumbsFor(parseRoute("/teams/t/games/g/film"), names)).toEqual([
      { label: "Varsity", href: "/teams/t" },
      { label: "Fall 2026", href: "/teams/t/seasons/s" },
      { label: "vs Issaquah", detail: "Dec 16", href: "/teams/t/games/g/stats" },
      { label: "Film" },
    ]);
  });

  it("goes through Film to film review", () => {
    expect(crumbsFor(parseRoute("/teams/t/games/g/film/watch"), names).map((c) => c.label)).toEqual([
      "Varsity",
      "Fall 2026",
      "vs Issaquah",
      "Film",
      "Review",
    ]);
  });

  it("ends on the season itself on a season page", () => {
    expect(crumbsFor(parseRoute("/teams/t/seasons/s"), names)).toEqual([
      { label: "Varsity", href: "/teams/t" },
      { label: "Fall 2026" },
    ]);
  });

  it("names players", () => {
    expect(crumbsFor(parseRoute("/teams/t/players/p"), names).map((c) => c.label)).toEqual(["Varsity", "#7 Ava"]);
  });

  it("has nothing on the team page or the live screen", () => {
    expect(crumbsFor(parseRoute("/teams/t"), names)).toEqual([]);
    expect(crumbsFor(parseRoute("/teams/t/games/g"), names)).toEqual([]);
  });

  it("leaves out a season that hasn't loaded", () => {
    expect(crumbsFor(parseRoute("/teams/t/games/g/stats"), { ...names, season: undefined }).map((c) => c.label)).toEqual([
      "Varsity",
      "vs Issaquah",
      "Stats",
    ]);
  });
});

describe("gameTabs", () => {
  it("adds History for admins and Score while the game is open", () => {
    const keys = (o: Parameters<typeof gameTabs>[2]) => gameTabs("t", "g", o).map((t) => t.key);
    expect(keys({ canScore: false, seesHistory: false, completed: false })).toEqual(["stats", "plays", "film"]);
    expect(keys({ canScore: true, seesHistory: true, completed: false })).toEqual(["stats", "plays", "film", "history", "live"]);
    expect(keys({ canScore: true, seesHistory: false, completed: true })).toEqual(["stats", "plays", "film"]);
  });
});

describe("gameHighlights", () => {
  const g = (id: string, game_date: string, status: Game["status"], extra: Partial<Game> = {}) =>
    ({ id, team_id: "t", opponent_name: id, game_date, status, result: null, game_data: {} as Game["game_data"], ...extra }) as Game;

  it("finds live games, the next scheduled game and the latest result", () => {
    const h = gameHighlights(
      [
        g("old", "2026-12-01", "completed"),
        g("recent", "2026-12-10", "completed"),
        g("live", "2026-12-17", "in_progress"),
        g("later", "2026-12-30", "scheduled"),
        g("soon", "2026-12-20", "scheduled"),
        g("missed", "2026-12-05", "scheduled"),
      ],
      "2026-12-17",
    );
    expect(h.live.map((x) => x.id)).toEqual(["live"]);
    expect(h.next?.id).toBe("soon");
    expect(h.last?.id).toBe("recent");
  });

  it("writes results from the team's side", () => {
    const score = (team: number, opponent: number) => ({ score: { team, opponent } }) as unknown as Game["game_data"];
    expect(resultLine(g("a", "2026-12-01", "completed", { result: "win", game_data: score(21, 14) }))).toBe("W 21-14");
    expect(resultLine(g("a", "2026-12-01", "completed", { game_data: score(7, 20) }))).toBe("L 7-20");
  });

  it("uses Washington's date", () => {
    expect(todayInWashington(new Date("2026-12-18T06:00:00Z"))).toBe("2026-12-17");
  });
});
