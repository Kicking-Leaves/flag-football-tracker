import { playerLabel } from "@/lib/types";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  computePlayerSeasonStats,
  getGames,
  getPlayer,
  getRosterEntriesForAthletes,
  getSchool,
  getSeasons,
  getTeam,
  getMyPlayerLinks,
  type RosterEntryWithTeam,
} from "@/lib/db";
import { playerPlays } from "@/lib/player-plays";
import type { Game, PlayerStats, Season } from "@/lib/types";
import { GAME_TYPE_LABELS, countsForSeason } from "@/lib/types";
import { makeEmptyPlayerStats } from "@/lib/game-engine";
import { addPlayerStats, playerStatsWithDerived } from "@/lib/derived-stats";

export const dynamic = "force-dynamic";

function hasPassing(p: PlayerStats): boolean {
  return p.offense.passAttempts > 0;
}
function hasRushing(p: PlayerStats): boolean {
  return p.offense.rushAttempts > 0;
}
function hasReceiving(p: PlayerStats): boolean {
  return p.offense.receptions > 0;
}
function hasDefense(p: PlayerStats): boolean {
  return (
    p.defense.flagPulls > 0 ||
    p.defense.interceptions > 0 ||
    p.defense.tacklesForLoss > 0 ||
    p.defense.passDeflections > 0 ||
    (p.defense.sacks ?? 0) > 0 ||
    (p.defense.fumbleRecoveries ?? 0) > 0 ||
    (p.defense.touchdowns ?? 0) > 0
  );
}

/**
 * This player's stat line in a game: by roster id (this entry, or the same
 * athlete's entries in other seasons), else by name and number for games
 * logged before roster ids.
 */
function lineFor(
  stats: Record<string, PlayerStats> | undefined,
  ids: Set<string>,
  name: string,
  number: string,
): PlayerStats | undefined {
  if (!stats) return undefined;
  for (const [id, ps] of Object.entries(stats)) if (ids.has(id)) return ps;
  return Object.entries(stats).find(([, ps]) => ps.name === name && ps.number === number)?.[1];
}

/**
 * Walk every completed game that counts toward the season and accumulate this
 * player's stats (see lineFor). Returns the aggregated PlayerStats and the
 * matching games (for per-season breakdowns).
 */
function aggregateCareer(
  games: Game[],
  ids: Set<string>,
  name: string,
  number: string,
): { total: PlayerStats; matchedGames: Game[] } {
  const total = makeEmptyPlayerStats(name, number);
  const matchedGames: Game[] = [];

  for (const g of games) {
    if (g.status !== "completed" || !countsForSeason(g)) continue;
    const gd = g.game_data;
    if (!gd?.playerStats) continue;
    const match = lineFor(playerStatsWithDerived(gd), ids, name, number);
    if (!match) continue;
    matchedGames.push(g);
    addPlayerStats(total, match);
  }
  return { total, matchedGames };
}

/** Varsity, then JV, then C-Team; other names alphabetically after. */
function teamRank(name: string): number {
  if (/varsity/i.test(name)) return 0;
  if (/\bjv\b|junior varsity/i.test(name)) return 1;
  if (/\bc[- ]?team\b/i.test(name)) return 2;
  return 3;
}

export default async function PlayerStatsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; pid: string }>;
  searchParams: Promise<{ team?: string }>;
}) {
  const { id: teamId, pid: playerId } = await params;
  const { team: teamParam } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const [team, player, allGames, seasons] = await Promise.all([
    getTeam(supabase, teamId),
    getPlayer(supabase, playerId),
    getGames(supabase, teamId),
    getSeasons(supabase, teamId),
  ]);

  if (!team || !player) notFound();
  if (player.team_id !== teamId) notFound();

  // Find the player's season (if assigned).
  const playerSeason: Season | null = player.season_id
    ? (seasons.find((s) => s.id === player.season_id) ?? null)
    : null;

  // Single-season stats (by ID — exact attribution from this player record).
  const { total: seasonTotal, lines } = computePlayerSeasonStats(
    playerSeason ? allGames.filter((g) => g.season_id === playerSeason.id) : allGames,
    player.id,
    player.name,
    player.number,
  );

  // Same athlete on the school's teams (e.g. JV and Varsity, other seasons).
  const athleteEntries: RosterEntryWithTeam[] = player.athlete_id
    ? await getRosterEntriesForAthletes(supabase, [player.athlete_id])
    : [];
  // Career stats across every season on this team: this roster entry and the
  // same athlete's entries in other seasons, so a new number doesn't split it.
  const careerIds = new Set([player.id, ...athleteEntries.filter((e) => e.team_id === teamId).map((e) => e.id)]);
  const { total: careerTotal, matchedGames } = aggregateCareer(
    allGames,
    careerIds,
    player.name,
    player.number,
  );

  // Per-season career breakdown: group matched games by season.
  const seasonBuckets = new Map<
    string,
    { season: Season | null; games: Game[]; total: PlayerStats }
  >();
  for (const g of matchedGames) {
    const key = g.season_id ?? "__legacy__";
    if (!seasonBuckets.has(key)) {
      const s =
        g.season_id != null
          ? (seasons.find((sn) => sn.id === g.season_id) ?? null)
          : null;
      seasonBuckets.set(key, {
        season: s,
        games: [],
        total: makeEmptyPlayerStats(player.name, player.number),
      });
    }
    const bucket = seasonBuckets.get(key)!;
    bucket.games.push(g);
    const ps = lineFor(playerStatsWithDerived(g.game_data), careerIds, player.name, player.number);
    if (ps) addPlayerStats(bucket.total, ps);
  }
  const orderedBuckets = Array.from(seasonBuckets.values()).sort((a, b) => {
    const ay = a.season?.year ?? -Infinity;
    const by = b.season?.year ?? -Infinity;
    return by - ay;
  });

  const showCareerPassing = hasPassing(careerTotal);
  const showCareerRushing = hasRushing(careerTotal);
  const showCareerReceiving = hasReceiving(careerTotal);
  const showCareerDefense = hasDefense(careerTotal);
  // Games in the totals: jamborees and scrimmages show in the log but not here.
  const seasonGamesPlayed = lines.filter((l) => l.stats !== null && countsForSeason(l.game)).length;
  const careerGamesPlayed = matchedGames.length;

  // Same athlete on the school's other teams (e.g. JV and Varsity): per-entry
  // stats plus a combined total. Attribution is by roster-entry id, exact.
  const onOtherTeams = athleteEntries.some((e) => e.team_id !== teamId);
  const school =
    onOtherTeams && team.school_id ? await getSchool(supabase, team.school_id) : null;
  const schoolRows: { entry: RosterEntryWithTeam; total: PlayerStats; games: number }[] = [];
  const schoolTotal = makeEmptyPlayerStats(player.name, player.number);
  if (onOtherTeams) {
    const gamesByTeam = new Map<string, Game[]>([[teamId, allGames]]);
    for (const tid of new Set(athleteEntries.map((e) => e.team_id))) {
      if (!gamesByTeam.has(tid)) gamesByTeam.set(tid, await getGames(supabase, tid));
    }
    for (const entry of athleteEntries) {
      const games = (gamesByTeam.get(entry.team_id) ?? []).filter(
        (g) => !entry.season_id || g.season_id === entry.season_id,
      );
      const { total, lines } = computePlayerSeasonStats(
        games,
        entry.id,
        entry.name,
        entry.number,
      );
      addPlayerStats(schoolTotal, total);
      // Games in the totals: jamborees and scrimmages don't count.
      schoolRows.push({ entry, total, games: lines.filter((l) => l.stats && countsForSeason(l.game)).length });
    }
    schoolRows.sort(
      (a, b) =>
        (b.entry.season_name ?? "").localeCompare(a.entry.season_name ?? "") ||
        a.entry.team_name.localeCompare(b.entry.team_name),
    );
  }
  const schoolGames = schoolRows.reduce((n, r) => n + r.games, 0);

  // The same totals split by team (every season on that team combined).
  const byTeam = new Map<string, { teamId: string; name: string; total: PlayerStats; games: number }>();
  for (const { entry, total, games } of schoolRows) {
    let t = byTeam.get(entry.team_id);
    if (!t) {
      t = { teamId: entry.team_id, name: entry.team_name, total: makeEmptyPlayerStats(player.name, player.number), games: 0 };
      byTeam.set(entry.team_id, t);
    }
    addPlayerStats(t.total, total);
    t.games += games;
  }
  const teamTotals = [...byTeam.values()].sort(
    (a, b) => teamRank(a.name) - teamRank(b.name) || a.name.localeCompare(b.name),
  );
  const selectedTeam = teamTotals.find((t) => t.teamId === teamParam) ?? null;
  const shownTotal = selectedTeam?.total ?? schoolTotal;
  const shownGames = selectedTeam?.games ?? schoolGames;
  const shownRows = selectedTeam ? schoolRows.filter((r) => r.entry.team_id === selectedTeam.teamId) : schoolRows;

  // Plays this player was in, newest game first, with film links where the
  // game has film ready to watch.
  const seasonGames = (playerSeason ? allGames.filter((g) => g.season_id === playerSeason.id) : allGames)
    .filter((g) => g.status !== "scheduled")
    .sort((a, b) => Date.parse(b.game_date) - Date.parse(a.game_date) || Date.parse(b.created_at ?? "") - Date.parse(a.created_at ?? ""));
  const [{ data: filmRows }, myLinks] = await Promise.all([
    supabase.from("rr_film_cameras").select("game_id").eq("team_id", teamId).eq("status", "ready"),
    getMyPlayerLinks(supabase, teamId, user.id).catch(() => []),
  ]);
  const gamesWithFilm = new Set((filmRows ?? []).map((r: { game_id: string }) => r.game_id));
  const playsByGame = seasonGames
    .map((game) => ({ game, plays: playerPlays(game.game_data, player.id), film: gamesWithFilm.has(game.id) }))
    .filter((g) => g.plays.length > 0);
  const myLink = myLinks.find((l) => l.player_id === player.id && l.status === "approved") ?? null;

  const rosterBackHref = playerSeason
    ? `/teams/${teamId}/roster?season=${playerSeason.id}`
    : `/teams/${teamId}/roster`;

  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-50 via-green-50 to-blue-50 pb-12">
      <div className="mx-auto max-w-3xl p-6">
        {/* Header / profile card */}
        <div className="mb-6 rounded-2xl bg-gradient-to-r from-blue-600 to-purple-600 p-6 text-white shadow-2xl">
          <Link
            href={rosterBackHref}
            className="text-sm text-blue-100 underline"
          >
            ← Roster
          </Link>
          <div className="mt-2 flex items-baseline gap-3">
            {player.number && (
              <span className="text-4xl font-bold text-yellow-300">
                #{player.number}
              </span>
            )}
            <h1 className="text-3xl font-bold">{player.name}</h1>
          </div>
          {myLink && (
            <span className="mt-2 inline-block rounded-full bg-yellow-300 px-3 py-1 text-xs font-bold uppercase text-gray-900">
              {myLink.relation === "self" ? "You" : "Your player"}
            </span>
          )}
          <div className="mt-2 space-y-1 text-sm text-blue-100">
            <p>
              {team.name}
              {playerSeason ? ` · ${playerSeason.displayName}` : ""}
            </p>
            {player.graduation_year && (
              <p>Class of {player.graduation_year}</p>
            )}
            {(player.position_offense || player.position_defense) && (
              <p>
                {player.position_offense ?? "—"} (Off) ·{" "}
                {player.position_defense ?? "—"} (Def)
              </p>
            )}
            {!player.active && (
              <p className="font-semibold text-orange-200">Inactive</p>
            )}
          </div>
          {player.notes && (
            <p className="mt-3 rounded-lg bg-white/10 p-3 text-sm">
              {player.notes}
            </p>
          )}
        </div>

        {/* Season totals (this player record's season) */}
        <section className="mb-6 rounded-2xl bg-white p-6 shadow-xl">
          <h2 className="mb-4 text-xl font-bold text-gray-800">
            {playerSeason
              ? `${playerSeason.displayName} Stats`
              : "Season Stats"}{" "}
            ({seasonGamesPlayed}{" "}
            {seasonGamesPlayed === 1 ? "game" : "games"})
          </h2>

          {!hasPassing(seasonTotal) &&
          !hasRushing(seasonTotal) &&
          !hasReceiving(seasonTotal) &&
          !hasDefense(seasonTotal) ? (
            <p className="text-sm text-gray-500">
              No stats recorded yet for this season.
            </p>
          ) : (
            <StatGrid total={seasonTotal} />
          )}
        </section>

        {/* Career totals across the team's history */}
        <section className="mb-6 rounded-2xl bg-white p-6 shadow-xl">
          <h2 className="mb-4 text-xl font-bold text-gray-800">
            Career Stats ({careerGamesPlayed}{" "}
            {careerGamesPlayed === 1 ? "game" : "games"})
          </h2>
          <p className="mb-3 text-xs text-gray-500">
            Aggregates every completed game on {team.name} where{" "}
            {playerLabel(player)} appeared.
          </p>
          {!showCareerPassing &&
          !showCareerRushing &&
          !showCareerReceiving &&
          !showCareerDefense ? (
            <p className="text-sm text-gray-500">No career stats yet.</p>
          ) : (
            <StatGrid total={careerTotal} />
          )}
        </section>

        {/* Combined across the school's teams (same athlete) */}
        {onOtherTeams && (
          <section id="by-team" className="mb-6 scroll-mt-4 rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="mb-1 text-xl font-bold text-gray-800">
              {selectedTeam ? selectedTeam.name : `All ${school?.name ?? "School"} Teams`} ({shownGames}{" "}
              {shownGames === 1 ? "game" : "games"})
            </h2>
            <p className="mb-3 text-xs text-gray-500">
              {selectedTeam
                ? `${player.name} on ${selectedTeam.name}, every season.`
                : `${player.name} on every team and season at the school.`}
            </p>
            <nav className="mb-4 flex flex-wrap gap-2" aria-label="Split by team">
              {[{ id: null as string | null, label: "All teams" }, ...teamTotals.map((t) => ({ id: t.teamId, label: t.name.replace(/^Woodinville\s+/i, "") }))].map(
                ({ id, label }) => {
                  const active = (selectedTeam?.teamId ?? null) === id;
                  return (
                    <Link
                      key={id ?? "all"}
                      href={`/teams/${teamId}/players/${playerId}${id ? `?team=${id}` : ""}#by-team`}
                      scroll={false}
                      replace
                      aria-current={active ? "page" : undefined}
                      className={`rounded-full px-4 py-1.5 text-sm font-bold ${
                        active ? "bg-gradient-to-r from-blue-600 to-purple-600 text-white shadow" : "bg-gray-100 text-gray-700"
                      }`}
                    >
                      {label}
                    </Link>
                  );
                },
              )}
            </nav>
            <ul className="mb-4 space-y-1 text-sm">
              {shownRows.map(({ entry, games }) => (
                <li key={entry.id} className="flex justify-between gap-3">
                  {entry.id === player.id ? (
                    <span className="font-semibold">
                      {entry.team_name}{entry.number ? ` #${entry.number}` : ""}
                      {entry.season_name ? ` · ${entry.season_name}` : ""} (this page)
                    </span>
                  ) : (
                    <Link
                      href={`/teams/${entry.team_id}/players/${entry.id}`}
                      className="font-semibold text-blue-700 underline"
                    >
                      {entry.team_name}{entry.number ? ` #${entry.number}` : ""}
                      {entry.season_name ? ` · ${entry.season_name}` : ""}
                    </Link>
                  )}
                  <span className="flex-shrink-0 text-gray-500">
                    {games} {games === 1 ? "game" : "games"}
                  </span>
                </li>
              ))}
            </ul>
            {hasPassing(shownTotal) ||
            hasRushing(shownTotal) ||
            hasReceiving(shownTotal) ||
            hasDefense(shownTotal) ? (
              <StatGrid total={shownTotal} />
            ) : (
              <p className="text-sm text-gray-500">No stats yet.</p>
            )}
          </section>
        )}

        {/* Per-season career breakdown */}
        {orderedBuckets.length > 1 && (
          <section className="mb-6 rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="mb-4 text-xl font-bold text-gray-800">
              Per-Season Breakdown
            </h2>
            <div className="space-y-3">
              {orderedBuckets.map((bucket, idx) => (
                <div
                  key={bucket.season?.id ?? `legacy-${idx}`}
                  className="rounded-xl border border-gray-100 bg-gray-50 p-4"
                >
                  <p className="mb-2 font-bold text-gray-800">
                    {bucket.season?.displayName ?? "(unassigned games)"} ·{" "}
                    {bucket.games.length}{" "}
                    {bucket.games.length === 1 ? "game" : "games"}
                  </p>
                  <p className="text-xs text-gray-600">
                    {summarizeLine(bucket.total)}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Per-game log for the player's current season */}
        <section className="rounded-2xl bg-white p-6 shadow-xl">
          <h2 className="mb-4 text-xl font-bold text-gray-800">Game Log</h2>
          {lines.length === 0 ? (
            <p className="text-sm text-gray-500">No completed games yet.</p>
          ) : (
            <div className="space-y-3">
              {lines.map(({ game, stats }) => {
                const teamScore = game.game_data?.score?.team ?? 0;
                const oppScore = game.game_data?.score?.opponent ?? 0;
                const win = teamScore > oppScore;
                const loss = teamScore < oppScore;
                return (
                  <Link
                    key={game.id}
                    href={`/teams/${teamId}/games/${game.id}/stats`}
                    className="block rounded-xl border border-gray-100 bg-gray-50 p-4 transition hover:bg-blue-50"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-gray-500">
                          {new Date(game.game_date).toLocaleDateString()}
                        </p>
                        <p className="font-bold text-gray-800">
                          vs {game.opponent_name}
                        </p>
                        {game.game_type && game.game_type !== "regular" && (
                          <p className="text-xs font-semibold text-gray-500">
                            {GAME_TYPE_LABELS[game.game_type]}
                            {!countsForSeason(game) && " · not in season totals"}
                          </p>
                        )}
                        {stats ? (
                          <p className="mt-1 text-xs text-gray-600">
                            {summarizeLine(stats)}
                          </p>
                        ) : (
                          <p className="mt-1 text-xs italic text-gray-400">
                            Did not record stats
                          </p>
                        )}
                      </div>
                      <div className="text-right">
                        <p
                          className={`font-bold ${
                            win
                              ? "text-green-600"
                              : loss
                                ? "text-red-500"
                                : "text-gray-600"
                          }`}
                        >
                          {teamScore} - {oppScore}
                        </p>
                        <p className="text-xs uppercase text-gray-400">
                          {win ? "W" : loss ? "L" : "T"}
                        </p>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        {/* Every play this player was in, with film links */}
        <section id="plays" className="mt-6 rounded-2xl bg-white p-6 shadow-xl">
          <h2 className="mb-1 text-xl font-bold text-gray-800">Plays</h2>
          <p className="mb-4 text-sm text-gray-500">
            Every play {player.name} was in{playerSeason ? ` in ${playerSeason.displayName}` : ""}.
            {gamesWithFilm.size > 0 && " Tap Watch to see it on film."}
          </p>
          {playsByGame.length === 0 ? (
            <p className="text-sm text-gray-500">No plays logged yet.</p>
          ) : (
            <div className="space-y-3">
              {playsByGame.map(({ game, plays, film }, i) => (
                <details key={game.id} open={i === 0} className="rounded-xl border border-gray-100 bg-gray-50">
                  <summary className="flex cursor-pointer items-center justify-between gap-3 p-4">
                    <span className="min-w-0">
                      <span className="block text-xs text-gray-500">
                        {new Date(game.game_date).toLocaleDateString()}
                        {game.game_type && game.game_type !== "regular" ? ` · ${GAME_TYPE_LABELS[game.game_type]}` : ""}
                      </span>
                      <span className="block font-bold text-gray-800">vs {game.opponent_name}</span>
                    </span>
                    <span className="shrink-0 text-sm text-gray-600">
                      {plays.length} {plays.length === 1 ? "play" : "plays"}
                    </span>
                  </summary>
                  <div className="border-t border-gray-100 px-4 pb-4 pt-2">
                    <div className="mb-2 flex flex-wrap gap-2 text-sm">
                      <Link
                        href={`/teams/${teamId}/games/${game.id}/stats`}
                        className="rounded-lg bg-white px-3 py-1.5 font-semibold text-blue-700 shadow-sm"
                      >
                        Game stats
                      </Link>
                      {film && (
                        <Link
                          href={`/teams/${teamId}/games/${game.id}/film/watch?player=${player.id}`}
                          className="rounded-lg bg-gray-900 px-3 py-1.5 font-semibold text-white"
                        >
                          ▶ All {plays.length} on film
                        </Link>
                      )}
                    </div>
                    <ol className="space-y-1.5">
                      {plays.map((p) => (
                        <li key={p.id} className="flex items-center gap-3 rounded-lg bg-white p-3 shadow-sm">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs text-gray-500">{p.label}</p>
                            <p className={`text-sm font-semibold ${p.touchdown ? "text-amber-700" : "text-gray-800"}`}>
                              {p.roles.join(", ")}
                            </p>
                            <p className="text-xs text-gray-600">{p.description}</p>
                          </div>
                          {film && p.timed && (
                            <Link
                              href={`/teams/${teamId}/games/${game.id}/film/watch?play=${p.id}&player=${player.id}`}
                              className="shrink-0 rounded-lg bg-gray-900 px-3 py-2 text-sm font-bold text-white"
                            >
                              ▶ Watch
                            </Link>
                          )}
                        </li>
                      ))}
                    </ol>
                  </div>
                </details>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function StatGrid({ total }: { total: PlayerStats }) {
  const showPassing = hasPassing(total);
  const showRushing = hasRushing(total);
  const showReceiving = hasReceiving(total);
  const showDefense = hasDefense(total);

  return (
    <div className="space-y-4">
      {showPassing && (
        <StatGroup
          title="Passing"
          items={[
            ["Att", total.offense.passAttempts],
            ["Cmp", total.offense.completions],
            ["Yds", total.offense.passingYards],
            ["TD", total.offense.passingTouchdowns ?? 0],
            ["INT", total.offense.interceptions],
          ]}
        />
      )}
      {showRushing && (
        <StatGroup
          title="Rushing"
          items={[
            ["Att", total.offense.rushAttempts],
            ["Yds", total.offense.rushingYards],
            ["TD", total.offense.rushingTouchdowns ?? 0],
          ]}
        />
      )}
      {showReceiving && (
        <StatGroup
          title="Receiving"
          items={[
            ["Rec", total.offense.receptions],
            ["Yds", total.offense.receivingYards],
            ["TD", total.offense.receivingTouchdowns ?? 0],
          ]}
        />
      )}
      {showDefense && (
        <StatGroup
          title="Defense"
          items={[
            ["Flag Pulls", total.defense.flagPulls],
            ["INT", total.defense.interceptions],
            ["TFL", total.defense.tacklesForLoss],
            ["Sacks", total.defense.sacks ?? 0],
            ["PD", total.defense.passDeflections],
            ["FR", total.defense.fumbleRecoveries ?? 0],
            ["TD", total.defense.touchdowns ?? 0],
          ]}
        />
      )}
    </div>
  );
}

function StatGroup({
  title,
  items,
}: {
  title: string;
  items: [string, number][];
}) {
  return (
    <div>
      <p className="mb-2 text-sm font-bold uppercase tracking-wide text-gray-500">
        {title}
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
        {items.map(([label, value]) => (
          <div key={label} className="rounded-xl bg-gray-50 p-3">
            <p className="text-xs font-semibold text-gray-500">{label}</p>
            <p className="text-2xl font-bold text-gray-800">{value}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Build a short one-line summary of a player's stat line for a single game. */
function summarizeLine(s: PlayerStats): string {
  const parts: string[] = [];
  const td = (n: number | undefined, what = "TD") => (n ? `, ${n} ${what}` : "");
  if (s.offense.passAttempts > 0) {
    parts.push(
      `${s.offense.completions}/${s.offense.passAttempts} ${s.offense.passingYards} yds${td(s.offense.passingTouchdowns, "pass TD")}`,
    );
  }
  if (s.offense.rushAttempts > 0) {
    parts.push(`${s.offense.rushAttempts} car / ${s.offense.rushingYards} yds${td(s.offense.rushingTouchdowns)}`);
  }
  if (s.offense.receptions > 0) {
    parts.push(`${s.offense.receptions} rec / ${s.offense.receivingYards} yds${td(s.offense.receivingTouchdowns)}`);
  }
  const defParts: string[] = [];
  if (s.defense.flagPulls > 0) defParts.push(`${s.defense.flagPulls} flags`);
  if (s.defense.interceptions > 0)
    defParts.push(`${s.defense.interceptions} INT`);
  if (s.defense.tacklesForLoss > 0)
    defParts.push(`${s.defense.tacklesForLoss} TFL`);
  if ((s.defense.sacks ?? 0) > 0) defParts.push(`${s.defense.sacks} sack${s.defense.sacks === 1 ? "" : "s"}`);
  if (s.defense.passDeflections > 0)
    defParts.push(`${s.defense.passDeflections} PD`);
  if ((s.defense.fumbleRecoveries ?? 0) > 0) defParts.push(`${s.defense.fumbleRecoveries} FR`);
  if ((s.defense.touchdowns ?? 0) > 0) defParts.push(`${s.defense.touchdowns} def TD`);
  if (defParts.length > 0) parts.push(defParts.join(", "));
  return parts.length > 0 ? parts.join(" · ") : "No stats this game";
}
