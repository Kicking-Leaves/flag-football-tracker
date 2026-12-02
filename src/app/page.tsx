import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  computeSeasonStats,
  getActiveSeason,
  getGames,
  getMyTeamRoles,
  getTeams,
  getAllMyPlayerLinks,
  getFollowableTeams,
  getPlayer,
} from "@/lib/db";
import { playerLabel } from "@/lib/types";
import { ROLE_LABELS } from "@/lib/permissions";
import LogoutButton from "./logout-button";
import FollowTeamsCard from "./FollowTeamsCard";
import FeedbackButton from "@/components/feedback/FeedbackButton";
import { newFeedbackCount } from "@/lib/feedback";
import { isSiteAdmin, pendingAccountCount } from "@/lib/admin";

export const dynamic = "force-dynamic";

export default async function Home() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const [teams, roles, siteAdmin] = await Promise.all([
    getTeams(supabase),
    getMyTeamRoles(supabase, user.id),
    isSiteAdmin(supabase),
  ]);
  const [pending, newFeedback] = siteAdmin
    ? await Promise.all([pendingAccountCount(supabase), newFeedbackCount(supabase)])
    : [0, 0];

  // For each team, pull the active season's games to surface a record summary.
  // Teams with no active season fall back to "all games" so legacy rows still
  // contribute to the headline number.
  // "My player" shortcuts under each team card.
  const myLinks = await getAllMyPlayerLinks(supabase, user.id).catch(() => []);
  const followable = await getFollowableTeams(supabase).catch(() => []);
  const myPlayers = (
    await Promise.all(
      myLinks.map(async (l) => {
        const p = await getPlayer(supabase, l.player_id).catch(() => null);
        return p ? { teamId: l.team_id, playerId: p.id, label: playerLabel(p), self: l.relation === "self" } : null;
      }),
    )
  ).filter((x): x is NonNullable<typeof x> => x !== null);

  const teamCards = await Promise.all(
    teams.map(async (t) => {
      const active = await getActiveSeason(supabase, t.id);
      const games = await getGames(supabase, t.id, active?.id ?? null);
      const season = computeSeasonStats(games);
      return { team: t, activeSeason: active, season, role: roles.get(t.id) ?? null };
    }),
  );

  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-50 via-green-50 to-blue-50">
      <div className="mx-auto max-w-4xl p-6">
        <div className="mb-8 rounded-2xl bg-gradient-to-r from-green-600 to-blue-600 p-8 text-white shadow-2xl">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="text-4xl font-bold">RouteRunnr</h1>
              <p className="mt-1 text-lg text-green-100">
                Flag football game tracking — WIAA Washington State Rules
              </p>
              <p className="mt-2 text-sm text-green-100">
                Signed in as {user.email}
              </p>
            </div>
            {/* Same-width buttons, centered, stacked on the right. */}
            <div className="flex w-36 shrink-0 flex-col items-stretch gap-2 sm:w-44">
              <LogoutButton className="rounded border border-white/60 px-4 py-2 text-center text-sm font-medium" />
              <FeedbackButton className="rounded border border-white/60 px-4 py-2 text-center text-sm font-medium" />
              {siteAdmin && (
                <Link
                  href={pending ? "/admin?status=pending" : "/admin"}
                  className="rounded border border-white/60 px-4 py-2 text-center text-sm font-medium"
                >
                  Site admin{pending ? ` (${pending} pending)` : ""}
                </Link>
              )}
              {siteAdmin && newFeedback > 0 && (
                <Link
                  href="/admin/feedback"
                  className="rounded border border-white/60 px-4 py-2 text-center text-sm font-medium"
                >
                  Feedback ({newFeedback} new)
                </Link>
              )}
            </div>
          </div>
          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Link
              href="/teams/new"
              className="flex items-center justify-center rounded-xl bg-white py-4 text-lg font-bold text-green-600 shadow-lg transition hover:bg-green-50"
            >
              + New Team
            </Link>
          </div>
        </div>

        <h2 className="mb-4 text-2xl font-bold text-gray-800">Your Teams</h2>

        {teamCards.length === 0 ? (
          <div className="rounded-xl bg-white p-12 text-center shadow">
            <p className="text-lg text-gray-500">
              No teams yet. Create a team, or open an invite link from your
              coach to join one.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {teamCards.map(({ team, activeSeason, season, role }) => (
              <div key={team.id}>
              <Link
                href={`/teams/${team.id}`}
                className="block rounded-xl bg-white p-6 shadow-lg transition hover:shadow-xl"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xl font-bold text-gray-800">
                      {team.name}
                      {role && (
                        <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 align-middle text-xs font-bold text-blue-700">
                          {ROLE_LABELS[role]}
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-sm text-gray-500">
                      {activeSeason
                        ? `${activeSeason.displayName} · `
                        : "No active season · "}
                      {team.player_count ?? 0} players · {season.gamesPlayed}{" "}
                      games played
                    </p>
                  </div>
                  <div className="text-right">
                    {season.gamesPlayed > 0 && (
                      <p className="text-2xl font-bold text-gray-800">
                        {season.wins}-{season.losses}
                        {season.ties > 0 ? `-${season.ties}` : ""}
                      </p>
                    )}
                    <p className="text-sm text-gray-400">View details →</p>
                  </div>
                </div>
              </Link>
              {myPlayers.some((m) => m.teamId === team.id) && (
                <div className="mt-2 flex flex-wrap gap-2 pl-2">
                  {myPlayers
                    .filter((m) => m.teamId === team.id)
                    .map((m) => (
                      <Link
                        key={m.playerId}
                        href={`/teams/${team.id}/players/${m.playerId}`}
                        className="rounded-full bg-gradient-to-r from-green-500 to-blue-500 px-4 py-2 text-sm font-bold text-white shadow"
                      >
                        {m.self ? "Me" : "My player"}: {m.label} →
                      </Link>
                    ))}
                </div>
              )}
              </div>
            ))}
          </div>
        )}

        {followable.length > 0 && <FollowTeamsCard teams={followable} />}
      </div>
    </main>
  );
}
