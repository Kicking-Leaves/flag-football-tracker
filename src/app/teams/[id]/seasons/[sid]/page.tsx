import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  computeSeasonStats,
  getGames,
  getMyTeamRole,
  getPlayers,
  getSeason,
  getTeam,
} from "@/lib/db";
import { can } from "@/lib/permissions";
import { generateSeasonCSV } from "@/lib/csv";
import {
  EXHIBITION_TYPES,
  GAME_TYPE_LABELS,
  inSeasonScope,
  SEASON_SCOPES,
  type Game,
  type SeasonScope,
} from "@/lib/types";
import SeasonExport, { type SeasonExportOption } from "./SeasonExport";
import ScheduledGameCard from "./ScheduledGameCard";

export const dynamic = "force-dynamic";

export default async function SeasonDetailPage({
  params,
}: {
  params: Promise<{ id: string; sid: string }>;
}) {
  const { id: teamId, sid: seasonId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const [team, season, role] = await Promise.all([
    getTeam(supabase, teamId),
    getSeason(supabase, seasonId),
    getMyTeamRole(supabase, teamId, user.id),
  ]);
  if (!team || !season || !role) notFound();
  const canCreate = can(role, "createGame");
  const canScore = can(role, "scoreGame");
  const canDelete = can(role, "deleteGame");
  if (season.team_id !== teamId) notFound();

  const [players, games] = await Promise.all([
    getPlayers(supabase, teamId, seasonId),
    getGames(supabase, teamId, seasonId),
  ]);
  const canExport = can(role, "exportStats");
  const stats = computeSeasonStats(games);
  const postseason = computeSeasonStats(games, "postseason");
  const jamboree = computeSeasonStats(games, "jamboree");
  const exhibitions = EXHIBITION_TYPES.map((type) => {
    const n = games.filter((g) => g.status === "completed" && g.game_type === type).length;
    return n > 0 ? `${n} ${GAME_TYPE_LABELS[type].toLowerCase()}${n === 1 ? "" : "s"}` : null;
  }).filter(Boolean);
  const exportTitle = `${team.name} ${season.displayName}`;
  const safeBase = exportTitle.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
  const exportOptions: SeasonExportOption[] = (
    SEASON_SCOPES as SeasonScope[]
  ).map((scope) => ({
    scope,
    csv: generateSeasonCSV(team.name, computeSeasonStats(games, scope), {
      seasonName: season.displayName,
      scope,
      games,
    }),
    filename: `${safeBase}_${scope === "full" ? "full-season" : scope}.csv`,
    games: games.filter((g) => g.status === "completed" && inSeasonScope(g, scope)).length,
  }));
  const completedGames = games.filter((g) => g.status === "completed");
  const inProgressGames = games.filter((g) => g.status === "in_progress");
  // Soonest first.
  const scheduledGames = games
    .filter((g) => g.status === "scheduled")
    .sort((a, b) => new Date(a.game_date).getTime() - new Date(b.game_date).getTime());

  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-50 via-green-50 to-blue-50">
      <div className="mx-auto max-w-4xl p-6">
        <div className="mb-6 rounded-2xl bg-gradient-to-r from-green-600 to-blue-600 p-6 text-white shadow-2xl">
          <Link
            href={`/teams/${teamId}`}
            className="text-sm text-green-100 underline"
          >
            ← {team.name}
          </Link>
          <div className="mt-2 flex flex-wrap items-baseline gap-3">
            <h1 className="text-3xl font-bold">{season.displayName}</h1>
            {season.is_active && (
              <span className="rounded-full bg-yellow-300 px-3 py-1 text-xs font-bold uppercase text-gray-900">
                Active
              </span>
            )}
          </div>
          <p className="mt-1 text-lg text-green-100">{team.name}</p>
          {stats.gamesPlayed > 0 && (
            <p className="mt-2 text-2xl font-bold text-yellow-300">
              {stats.wins}-{stats.losses}
              {stats.ties > 0 ? `-${stats.ties}` : ""} · {stats.gamesPlayed}{" "}
              games
            </p>
          )}
          {postseason.gamesPlayed > 0 && (
            <p className="mt-1 text-sm text-green-100">
              Postseason {postseason.wins}-{postseason.losses}
              {postseason.ties > 0 ? `-${postseason.ties}` : ""}
            </p>
          )}
          {jamboree.gamesPlayed > 0 && (
            <p className="mt-1 text-sm text-green-100">
              Jamboree {jamboree.wins}-{jamboree.losses}
              {jamboree.ties > 0 ? `-${jamboree.ties}` : ""}
            </p>
          )}
          {exhibitions.length > 0 && (
            <p className="mt-1 text-sm text-green-100">Not counting {exhibitions.join(" or ")}</p>
          )}
          <div className={`mt-4 grid gap-3 ${canCreate ? "grid-cols-2" : "grid-cols-1"}`}>
            <Link
              href={`/teams/${teamId}/roster?season=${seasonId}`}
              className="rounded-xl bg-white py-3 text-center font-bold text-green-700 shadow-lg"
            >
              Roster ({players.length})
            </Link>
            {canCreate && (
              <Link
                href={`/teams/${teamId}/games/new?season=${seasonId}`}
                className="rounded-xl bg-yellow-400 py-3 text-center font-bold text-gray-900 shadow-lg"
              >
                + New Game
              </Link>
            )}
          </div>
        </div>

        {/* Season summary */}
        {stats.gamesPlayed > 0 && (
          <section className="mb-6 rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-xl font-bold text-gray-800">Season Summary</h2>
              <Link
                href={`/teams/${teamId}/seasons/${seasonId}/stats`}
                className="shrink-0 rounded-xl bg-purple-600 px-4 py-2 text-sm font-bold text-white shadow"
              >
                Full season stats →
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Points For" value={stats.totalPointsFor} />
              <Stat label="Points Against" value={stats.totalPointsAgainst} />
              <Stat
                label="Total Yards"
                value={stats.offense.passingYards + stats.offense.rushingYards}
              />
              <Stat label="Touchdowns" value={stats.offense.touchdowns} />
              <Stat label="Player Sacks" value={stats.sacks.playerSacks} />
              <Stat label="Coverage Sacks" value={stats.sacks.coverageSacks} />
              <Stat label="Interceptions" value={stats.defense.interceptions} />
              <Stat label="Flag Pulls" value={stats.defense.flagPulls} />
            </div>
          </section>
        )}

        {canExport && (
          <section className="mb-6 rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="mb-4 text-xl font-bold text-gray-800">
              Export Season Stats
            </h2>
            <SeasonExport options={exportOptions} title={exportTitle} />
          </section>
        )}

        {/* In-progress games */}
        {inProgressGames.length > 0 && (
          <section className="mb-6">
            <h2 className="mb-4 text-xl font-bold text-gray-800">
              In Progress
            </h2>
            <div className="space-y-3">
              {inProgressGames.map((g) => {
                const watchHref = `/teams/${teamId}/games/${g.id}/plays`;
                const scoreboard = (
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-gray-500">
                        {new Date(g.game_date).toLocaleDateString()}
                      </p>
                      <p className="text-lg font-bold text-gray-800">
                        vs {g.opponent_name}
                      </p>
                      <GameTypeTag game={g} />
                      {!canScore && (
                        <p className="mt-1 text-sm text-blue-600">Live · tap to follow →</p>
                      )}
                    </div>
                    <p className="text-2xl font-bold">
                      {g.game_data.score?.team ?? 0} -{" "}
                      {g.game_data.score?.opponent ?? 0}
                    </p>
                  </div>
                );
                if (!canScore) {
                  return (
                    <Link
                      key={g.id}
                      href={watchHref}
                      className="block rounded-xl bg-white p-5 shadow-lg transition hover:shadow-xl"
                    >
                      {scoreboard}
                    </Link>
                  );
                }
                // Scorers choose: follow along (play-by-play, stats one tap away) or keep score.
                return (
                  <div key={g.id} className="rounded-xl bg-white p-5 shadow-lg">
                    {scoreboard}
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <Link
                        href={watchHref}
                        className="rounded-xl bg-blue-50 py-2.5 text-center text-sm font-bold text-blue-700 ring-1 ring-blue-200"
                      >
                        Watch live
                      </Link>
                      <Link
                        href={`/teams/${teamId}/games/${g.id}`}
                        className="rounded-xl bg-green-600 py-2.5 text-center text-sm font-bold text-white shadow"
                      >
                        Score game
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Scheduled games */}
        {scheduledGames.length > 0 && (
          <section className="mb-6">
            <h2 className="mb-1 text-xl font-bold text-gray-800">Upcoming</h2>
            {canCreate && (
              <p className="mb-3 text-sm text-gray-500">Press and hold a game to edit or delete it.</p>
            )}
            <div className="space-y-3">
              {scheduledGames.map((g) => (
                <ScheduledGameCard key={g.id} game={g} canEdit={canCreate} canDelete={canDelete}>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm text-gray-500">
                        {new Date(g.game_date).toLocaleDateString()}
                      </p>
                      <p className="text-lg font-bold text-gray-800">vs {g.opponent_name}</p>
                      <GameTypeTag game={g} />
                    </div>
                    {canScore && (
                      <Link
                        href={`/teams/${teamId}/games/${g.id}`}
                        className="whitespace-nowrap rounded-xl bg-green-600 px-4 py-3 text-sm font-bold text-white shadow"
                      >
                        Start scoring
                      </Link>
                    )}
                  </div>
                </ScheduledGameCard>
              ))}
            </div>
          </section>
        )}

        {/* Schedule / history */}
        <section>
          <h2 className="mb-4 text-xl font-bold text-gray-800">Schedule</h2>
          {completedGames.length === 0 && inProgressGames.length === 0 && scheduledGames.length === 0 ? (
            <div className="rounded-xl bg-white p-8 text-center shadow">
              <p className="text-gray-500">No games yet this season.</p>
              {canCreate && (
                <Link
                  href={`/teams/${teamId}/games/new?season=${seasonId}`}
                  className="mt-3 inline-block rounded-lg bg-yellow-400 px-4 py-2 text-sm font-bold text-gray-900"
                >
                  + Add the first game
                </Link>
              )}
            </div>
          ) : completedGames.length === 0 ? null : (
            <div className="space-y-3">
              {completedGames.map((g) => {
                const teamScore = g.game_data.score?.team ?? 0;
                const oppScore = g.game_data.score?.opponent ?? 0;
                const win = teamScore > oppScore;
                const loss = teamScore < oppScore;
                return (
                  <Link
                    key={g.id}
                    href={`/teams/${teamId}/games/${g.id}/stats`}
                    className="block rounded-xl bg-white p-5 shadow transition hover:shadow-md"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm text-gray-500">
                          {new Date(g.game_date).toLocaleDateString()}
                        </p>
                        <p className="text-lg font-bold text-gray-800">
                          vs {g.opponent_name}
                        </p>
                        <GameTypeTag game={g} />
                      </div>
                      <div className="text-right">
                        <p
                          className={`text-xl font-bold ${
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
                          {win ? "Win" : loss ? "Loss" : "Tie"}
                        </p>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

/** Marks scrimmages, jamborees and postseason games; regular season games need no tag. */
function GameTypeTag({ game }: { game: Game }) {
  const type = game.game_type ?? "regular";
  if (type === "regular") return null;
  return (
    <span
      className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-bold ${
        type === "postseason"
          ? "bg-yellow-100 text-yellow-800"
          : "bg-gray-200 text-gray-700"
      }`}
    >
      {GAME_TYPE_LABELS[type]}
    </span>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-gray-50 p-3">
      <p className="text-xs font-semibold text-gray-600">{label}</p>
      <p className="text-2xl font-bold text-gray-800">{value}</p>
    </div>
  );
}
