import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  computeSeasonStats,
  getGames,
  getMyTeamRole,
  getSchools,
  getSeasons,
  getTeam,
  getTeamOverlayToken,
  getMyPlayerLinks,
  getPlayers,
  getTeamPlayerLinks,
} from "@/lib/db";
import { EXHIBITION_TYPES, GAME_TYPE_LABELS, comparePlayers, playerLabel, type GameType, type Season } from "@/lib/types";
import { ROLE_LABELS, can } from "@/lib/permissions";
import { gameHighlights, todayInWashington } from "@/lib/highlights";
import GameHighlightsRow from "@/components/game/GameHighlightsRow";
import { getTeamFilmInbox } from "@/lib/film/db";
import FilmInboxCard from "./FilmInboxCard";
import OverlayLinkCard from "@/components/overlay/OverlayLinkCard";
import LeaveTeamButton from "./LeaveTeamButton";
import NewSeasonForm from "./NewSeasonForm";
import SeasonRowActions from "./SeasonRowActions";
import SchoolPicker from "./SchoolPicker";
import MyPlayersCard, { type MyPlayerLinkView } from "./MyPlayersCard";

export const dynamic = "force-dynamic";

export default async function TeamDashboardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const [team, role] = await Promise.all([
    getTeam(supabase, id),
    getMyTeamRole(supabase, id, user.id),
  ]);
  if (!team || !role) notFound();
  const isStaff = can(role, "manageTeam");

  const [seasons, schools, filmInbox, overlayToken] = await Promise.all([
    getSeasons(supabase, id),
    isStaff ? getSchools(supabase) : Promise.resolve([]),
    // Admins, coaches and stat keepers see the film inbox (including folders
    // that didn't match a game). Film isn't required for the dashboard, so
    // skip the card if the lookup fails.
    can(role, "scoreGame") ? getTeamFilmInbox(supabase, id).catch(() => null) : Promise.resolve(null),
    // The stream link is for whoever runs the cameras; scorers hand it out.
    can(role, "scoreGame") ? getTeamOverlayToken(supabase, id).catch(() => null) : Promise.resolve(null),
  ]);

  // For each season compute its record in parallel.
  const seasonCards = await Promise.all(
    seasons.map(async (s) => {
      const games = await getGames(supabase, id, s.id);
      const stats = computeSeasonStats(games);
      return {
        season: s,
        stats,
        totalGames: games.length,
        completedExhibitions: EXHIBITION_TYPES.map((type) => ({
          type,
          count: games.filter((g) => g.status === "completed" && g.game_type === type).length,
        })).filter((e) => e.count > 0),
      };
    }),
  );

  // "My players": your links, this season's roster to pick from, and (for
  // admins and coaches) how many requests are waiting.
  const [myLinks, teamPlayers, teamLinks] = await Promise.all([
    getMyPlayerLinks(supabase, id, user.id).catch(() => []),
    getPlayers(supabase, id),
    can(role, "manageMembers") ? getTeamPlayerLinks(supabase, id).catch(() => []) : Promise.resolve([]),
  ]);
  const playerById = new Map(teamPlayers.map((p) => [p.id, p]));
  const myLinkViews: MyPlayerLinkView[] = myLinks
    .filter((l) => playerById.has(l.player_id))
    .map((l) => ({
      id: l.id,
      playerId: l.player_id,
      label: playerLabel(playerById.get(l.player_id)!),
      relation: l.relation,
      pending: l.status === "pending",
    }));
  const activeSeason = seasons.find((s) => s.is_active) ?? seasons[0] ?? null;
  const pickRoster = teamPlayers
    .filter((p) => p.active && (!activeSeason || p.season_id === activeSeason.id))
    .sort(comparePlayers)
    .map((p) => ({ id: p.id, label: playerLabel(p) }));
  const showMyPlayers = role === "parent" || role === "player" || myLinkViews.length > 0;
  const pendingLinkRequests = teamLinks.filter((l) => l.status === "pending").length;

  // Detect any legacy games (no season_id) so the user knows about them.
  const allGames = await getGames(supabase, id);
  const legacyGames = allGames.filter((g) => !g.season_id);

  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-50 via-green-50 to-blue-50">
      <div className="mx-auto max-w-4xl p-6">
        <div className="mb-6 rounded-2xl bg-gradient-to-r from-green-600 to-blue-600 p-6 text-white shadow-2xl">
          <h1 className="text-3xl font-bold">{team.name}</h1>
          <p className="mt-1 text-sm text-green-100">
            {seasons.length} {seasons.length === 1 ? "season" : "seasons"} ·
            Your role: {ROLE_LABELS[role]}
          </p>
          {can(role, "manageMembers") && (
            <Link
              href={`/teams/${id}/members`}
              className="mt-4 inline-block rounded-xl bg-white px-4 py-2 text-sm font-bold text-green-700 shadow"
            >
              Members & invites
            </Link>
          )}
        </div>

        <GameHighlightsRow
          teamId={id}
          highlights={gameHighlights(allGames, todayInWashington())}
          canScore={can(role, "scoreGame")}
          className="mb-6"
        />

        <section className="mb-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-xl font-bold text-gray-800">Seasons</h2>
          </div>

          {seasonCards.length === 0 ? (
            <div className="rounded-xl bg-white p-8 text-center shadow">
              <p className="text-gray-500">
                {isStaff
                  ? "No seasons yet. Create one below to start tracking games."
                  : "No seasons yet."}
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {seasonCards.map(({ season, stats, totalGames, completedExhibitions }) => (
                <SeasonCard
                  key={season.id}
                  teamId={id}
                  season={season}
                  wins={stats.wins}
                  losses={stats.losses}
                  ties={stats.ties}
                  gamesPlayed={stats.gamesPlayed}
                  completedExhibitions={completedExhibitions}
                  totalGames={totalGames}
                  canManage={isStaff}
                />
              ))}
            </ul>
          )}

          {isStaff && (
            <div className="mt-4">
              <NewSeasonForm teamId={id} existingYears={seasons.map((s) => s)} />
            </div>
          )}
        </section>

        {showMyPlayers && (
          <MyPlayersCard
            teamId={id}
            userId={user.id}
            isPlayer={role === "player"}
            isStaff={can(role, "manageMembers")}
            links={myLinkViews}
            roster={pickRoster}
          />
        )}

        {pendingLinkRequests > 0 && (
          <Link
            href={`/teams/${id}/members#player-links`}
            className="mb-6 block rounded-2xl bg-amber-100 p-4 font-bold text-amber-900 shadow"
          >
            {pendingLinkRequests} {pendingLinkRequests === 1 ? "parent or player is" : "parents or players are"} waiting
            for you to approve their player link →
          </Link>
        )}

        {filmInbox && <FilmInboxCard teamId={id} inbox={filmInbox} />}

        {overlayToken && <OverlayLinkCard teamId={id} teamToken={overlayToken} canReset={isStaff} />}

        {isStaff && (
          <SchoolPicker
            teamId={id}
            schools={schools}
            currentSchoolId={team.school_id ?? null}
          />
        )}

        {legacyGames.length > 0 && (
          <section className="rounded-2xl bg-yellow-50 p-5 shadow">
            <h3 className="text-sm font-bold text-yellow-900">
              {legacyGames.length} game{legacyGames.length === 1 ? "" : "s"} not
              yet assigned to a season
            </h3>
            <p className="mt-1 text-xs text-yellow-800">
              These games were created before seasons existed and remain
              accessible from individual game pages.
            </p>
          </section>
        )}

        {!can(role, "manageMembers") && (
          <div className="mt-8 text-center">
            <LeaveTeamButton teamId={id} userId={user.id} fan={role === "fan"} />
          </div>
        )}
      </div>
    </main>
  );
}

interface SeasonCardProps {
  teamId: string;
  season: Season;
  wins: number;
  losses: number;
  ties: number;
  gamesPlayed: number;
  /** Finished scrimmages and jamborees, which gamesPlayed leaves out. */
  completedExhibitions: { type: GameType; count: number }[];
  totalGames: number;
  canManage: boolean;
}

function SeasonCard({
  teamId,
  season,
  wins,
  losses,
  ties,
  gamesPlayed,
  completedExhibitions,
  totalGames,
  canManage,
}: SeasonCardProps) {
  const record =
    gamesPlayed > 0
      ? `${wins}-${losses}${ties > 0 ? `-${ties}` : ""}`
      : null;
  return (
    <li className="overflow-hidden rounded-xl bg-white shadow-lg transition hover:shadow-xl">
      <Link
        href={`/teams/${teamId}/seasons/${season.id}`}
        className="block p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold text-gray-800">
                {season.displayName}
              </h3>
              {season.is_active && (
                <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold uppercase text-green-700">
                  Active
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-gray-500">
              {totalGames} {totalGames === 1 ? "game" : "games"} ·{" "}
              {completedLabel(gamesPlayed, completedExhibitions)}
            </p>
          </div>
          {record && (
            <div className="text-right">
              <p className="text-2xl font-bold text-gray-800">{record}</p>
            </div>
          )}
        </div>
      </Link>
      {canManage && !season.is_active && (
        <div className="border-t border-gray-100 bg-gray-50 px-5 py-2">
          <SeasonRowActions seasonId={season.id} teamId={teamId} />
        </div>
      )}
    </li>
  );
}

/**
 * "4 completed", "3 jamborees completed" (none of the season's games played
 * yet), or "4 completed · 3 jamborees, 1 scrimmage".
 */
function completedLabel(seasonGames: number, exhibitions: { type: GameType; count: number }[]): string {
  const extra = exhibitions
    .map(({ type, count }) => `${count} ${GAME_TYPE_LABELS[type].toLowerCase()}${count === 1 ? "" : "s"}`)
    .join(", ");
  if (!extra) return `${seasonGames} completed`;
  if (seasonGames === 0) return `${extra} completed`;
  return `${seasonGames} completed · ${extra}`;
}
