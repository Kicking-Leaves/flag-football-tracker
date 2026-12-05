import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { computeSeasonStats, getGames, getMyTeamRole, getPlayers, getSeason, getTeam } from "@/lib/db";
import { can } from "@/lib/permissions";
import { generateSeasonCSV } from "@/lib/csv";
import StatsTable, {
  defenseRows,
  passingRows,
  receivingRows,
  rushingRows,
  type PlayerStatsWithId,
} from "@/components/game/StatsTable";
import StatTile from "@/components/game/StatTile";
import CSVExport from "@/components/game/CSVExport";
import { GAME_TYPE_LABELS, inSeasonScope, SEASON_SCOPE_LABELS, type SeasonScope } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Tab order: everything that counts first, then the splits. */
const SCOPES: SeasonScope[] = ["full", "regular", "postseason", "jamboree"];

function record(s: { wins: number; losses: number; ties: number }): string {
  return `${s.wins}-${s.losses}${s.ties > 0 ? `-${s.ties}` : ""}`;
}

/** "12.5" per game, or "" with no games. */
function perGame(total: number, games: number): string {
  if (!games) return "";
  const v = total / games;
  return `${Number.isInteger(v) ? v : v.toFixed(1)} per game`;
}

/** Season totals laid out like the end-of-game stats, for the whole season or one kind of game. */
export default async function SeasonStatsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; sid: string }>;
  searchParams: Promise<{ scope?: string }>;
}) {
  const { id: teamId, sid: seasonId } = await params;
  const { scope: scopeParam } = await searchParams;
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
  if (!team || !season || !role || season.team_id !== teamId) notFound();

  const [games, roster] = await Promise.all([getGames(supabase, teamId, seasonId), getPlayers(supabase, teamId)]);
  const completed = games.filter((g) => g.status === "completed");
  // Only offer a split when it has games (the full season always shows).
  const scopes = SCOPES.filter((s) => s === "full" || completed.some((g) => inSeasonScope(g, s)));
  const scope: SeasonScope = scopes.includes(scopeParam as SeasonScope) ? (scopeParam as SeasonScope) : "full";
  const stats = computeSeasonStats(games, scope);
  const n = stats.gamesPlayed;
  const scrimmages = completed.filter((g) => g.game_type === "scrimmage").length;

  const rosterIds = new Set(roster.map((p) => p.id));
  const players: PlayerStatsWithId[] = Object.entries(stats.playerStats).map(([id, p]) => ({
    ...p,
    id: rosterIds.has(id) ? id : undefined,
  }));
  const playerHref = (pid: string) => `/teams/${teamId}/players/${pid}`;
  // Leaders first in each table.
  const by = (f: (p: PlayerStatsWithId) => number) => [...players].sort((a, b) => f(b) - f(a));
  const passers = by((p) => p.offense.passingYards * 1000 + p.offense.passAttempts);
  const rushers = by((p) => p.offense.rushingYards * 1000 + p.offense.rushAttempts);
  const receivers = by((p) => p.offense.receivingYards * 1000 + p.offense.receptions);
  const defenders = by((p) => p.defense.flagPulls * 1000 + p.defense.interceptions * 100 + (p.defense.sacks ?? 0));

  const off = stats.offense;
  const def = stats.defense;
  const results = completed
    .filter((g) => inSeasonScope(g, scope))
    .sort((a, b) => Date.parse(a.game_date) - Date.parse(b.game_date));

  const title = `${team.name} ${season.displayName}`;
  const safeBase = title.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
  const csv = can(role, "exportStats")
    ? generateSeasonCSV(team.name, stats, { seasonName: season.displayName, scope, games })
    : null;

  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-50 via-green-50 to-blue-50 pb-24">
      <div className="mx-auto max-w-3xl p-6">
        <div className="mb-6 rounded-2xl bg-gradient-to-r from-purple-600 to-blue-600 p-6 text-white shadow-2xl">
          <Link href={`/teams/${teamId}/seasons/${seasonId}`} className="text-sm text-purple-100 underline">
            ← {title}
          </Link>
          <h1 className="mt-2 text-3xl font-bold">Season Statistics</h1>
          <p className="text-lg">{title}</p>
          {n > 0 ? (
            <>
              <p className="mt-3 text-4xl font-bold">{record(stats)}</p>
              <p className="mt-1 text-sm text-purple-100">
                {SEASON_SCOPE_LABELS[scope]} · {n} {n === 1 ? "game" : "games"} · {stats.totalPointsFor}-
                {stats.totalPointsAgainst} points
              </p>
            </>
          ) : (
            <p className="mt-3 text-purple-100">No finished games yet.</p>
          )}
          {scope !== "jamboree" && scrimmages > 0 && (
            <p className="mt-1 text-xs text-purple-100">
              Scrimmages don&apos;t count ({scrimmages} not included).
            </p>
          )}
          {scopes.length > 1 && (
            <nav className="mt-4 flex flex-wrap gap-2" aria-label="Which games">
              {scopes.map((s) => (
                <Link
                  key={s}
                  href={`/teams/${teamId}/seasons/${seasonId}/stats${s === "full" ? "" : `?scope=${s}`}`}
                  scroll={false}
                  aria-current={s === scope ? "page" : undefined}
                  className={`rounded-xl px-4 py-2 text-sm font-bold shadow ${
                    s === scope ? "bg-white text-purple-700" : "bg-white/20 text-white"
                  }`}
                >
                  {SEASON_SCOPE_LABELS[s]}
                </Link>
              ))}
            </nav>
          )}
        </div>

        {n > 0 && (
          <>
            <section className="mb-4 rounded-2xl bg-white p-6 shadow-xl">
              <h3 className="mb-4 text-xl font-bold text-gray-800">Scoring</h3>
              <div className="grid grid-cols-2 gap-4">
                <StatTile label="Points For" value={stats.totalPointsFor} sub={perGame(stats.totalPointsFor, n)} accent />
                <StatTile
                  label="Points Against"
                  value={stats.totalPointsAgainst}
                  sub={perGame(stats.totalPointsAgainst, n)}
                />
              </div>
            </section>

            <section className="mb-4 rounded-2xl bg-white p-6 shadow-xl">
              <h3 className="mb-4 text-xl font-bold text-gray-800">Team Offense</h3>
              <div className="grid grid-cols-2 gap-4">
                <StatTile label="Total Plays" value={off.totalPlays} sub={perGame(off.totalPlays, n)} />
                <StatTile label="1st Downs" value={off.firstDowns} sub={perGame(off.firstDowns, n)} />
                <StatTile label="Touchdowns" value={off.touchdowns} sub={perGame(off.touchdowns, n)} accent />
                <StatTile label="Pass Yards" value={off.passingYards} sub={perGame(off.passingYards, n)} />
                <StatTile label="Rush Yards" value={off.rushingYards} sub={perGame(off.rushingYards, n)} />
                <StatTile
                  label="Total Yards"
                  value={off.passingYards + off.rushingYards}
                  sub={perGame(off.passingYards + off.rushingYards, n)}
                  accent
                />
                <StatTile
                  label="Pass Att / Cmp"
                  value={`${off.completions}/${off.passAttempts}`}
                  sub={off.passAttempts ? `${Math.round((off.completions / off.passAttempts) * 100)}% complete` : ""}
                />
                <StatTile label="Rush Att" value={off.rushAttempts} sub={perGame(off.rushAttempts, n)} />
                <StatTile label="Interceptions Thrown" value={off.interceptions} />
                <StatTile label="Sacked" value={stats.sacks.sackedAllowed} />
                <StatTile label="Coverage Sacks Allowed" value={stats.sacks.coverageSacksAllowed} />
                <StatTile label="Fumbles / Lost" value={`${stats.fumbles.fumbles}/${stats.fumbles.fumblesLost}`} />
                {stats.returnTouchdowns.allowed > 0 && (
                  <StatTile label="Returned for TD Against" value={stats.returnTouchdowns.allowed} />
                )}
              </div>
            </section>

            <section className="mb-4 rounded-2xl bg-white p-6 shadow-xl">
              <h3 className="mb-4 text-xl font-bold text-gray-800">Team Defense</h3>
              <div className="grid grid-cols-2 gap-4">
                <StatTile label="Flag Pulls" value={def.flagPulls} sub={perGame(def.flagPulls, n)} />
                <StatTile label="Interceptions" value={def.interceptions} />
                <StatTile label="Player Sacks" value={stats.sacks.playerSacks} />
                <StatTile label="Coverage Sacks" value={stats.sacks.coverageSacks} />
                <StatTile label="Fumble Recoveries" value={stats.fumbles.recoveries} />
                <StatTile
                  label="Defensive TDs"
                  value={stats.returnTouchdowns.ours}
                  accent={stats.returnTouchdowns.ours > 0}
                />
                <StatTile label="Forced Punts" value={def.forcedPunts} />
                <StatTile label="Turnovers on Downs" value={def.turnoversOnDowns} />
              </div>
            </section>

            <StatsTable
              title="Passing"
              headers={["Player", "CMP", "ATT", "YDS", "TD", "INT"]}
              rows={passingRows(passers, playerHref)}
            />
            <StatsTable
              title="Rushing"
              headers={["Player", "ATT", "YDS", "TD"]}
              rows={rushingRows(rushers, playerHref)}
            />
            <StatsTable
              title="Receiving"
              headers={["Player", "REC", "YDS", "TD"]}
              rows={receivingRows(receivers, playerHref)}
            />
            <StatsTable
              title="Defense"
              headers={["Player", "Tackles", "TFL", "Sacks", "INT", "PD", "FR", "TD"]}
              rows={defenseRows(defenders, playerHref)}
            />

            <section className="mb-4 rounded-2xl bg-white p-6 shadow-xl">
              <h3 className="mb-4 text-xl font-bold text-gray-800">Games</h3>
              <ul className="divide-y divide-gray-100">
                {results.map((g) => {
                  const us = g.game_data.score?.team ?? 0;
                  const them = g.game_data.score?.opponent ?? 0;
                  const type = g.game_type ?? "regular";
                  return (
                    <li key={g.id}>
                      <Link
                        href={`/teams/${teamId}/games/${g.id}/stats`}
                        className="flex items-center justify-between gap-3 py-3 hover:bg-gray-50"
                      >
                        <span className="min-w-0">
                          <span className="block font-bold text-gray-800">vs {g.opponent_name}</span>
                          <span className="block text-xs text-gray-500">
                            {new Date(g.game_date).toLocaleDateString()}
                            {type !== "regular" && ` · ${GAME_TYPE_LABELS[type]}`}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 font-bold tabular-nums ${
                            us > them ? "text-green-600" : us < them ? "text-red-500" : "text-gray-600"
                          }`}
                        >
                          {us > them ? "W" : us < them ? "L" : "T"} {us}-{them}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>

            {csv && (
              <section className="mt-6 rounded-2xl bg-white p-6 shadow-xl">
                <h3 className="mb-4 text-xl font-bold text-gray-800">Export</h3>
                <CSVExport
                  csv={csv}
                  filename={`${safeBase}_${scope === "full" ? "full-season" : scope}.csv`}
                  emailSubject={`Season Stats: ${title} (${SEASON_SCOPE_LABELS[scope]})`}
                  emailBody={`${title} ${SEASON_SCOPE_LABELS[scope]}: ${record(stats)}\n\n`}
                />
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
