import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  getActiveInvites,
  getMyTeamRole,
  getPlayers,
  getSeasons,
  getTeam,
  getTeamMembers,
  getTeamPlayerLinks,
} from "@/lib/db";
import { comparePlayers, playerLabel } from "@/lib/types";
import { can } from "@/lib/permissions";
import MembersManager from "./MembersManager";
import PlayerLinksManager from "./PlayerLinksManager";

export const dynamic = "force-dynamic";

export default async function TeamMembersPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: teamId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/auth/login?next=${encodeURIComponent(`/teams/${teamId}/members`)}`);

  const [team, role] = await Promise.all([
    getTeam(supabase, teamId),
    getMyTeamRole(supabase, teamId, user.id),
  ]);
  if (!team || !role) notFound();
  if (!can(role, "manageMembers")) redirect(`/teams/${teamId}`);

  const [members, invites, links, players, seasons] = await Promise.all([
    getTeamMembers(supabase, teamId),
    getActiveInvites(supabase, teamId),
    getTeamPlayerLinks(supabase, teamId).catch(() => []),
    getPlayers(supabase, teamId),
    getSeasons(supabase, teamId),
  ]);
  const playerLabels = Object.fromEntries(players.map((p) => [p.id, playerLabel(p)]));
  const activeSeason = seasons.find((s) => s.is_active) ?? seasons[0] ?? null;
  const roster = players
    .filter((p) => p.active && (!activeSeason || p.season_id === activeSeason.id))
    .sort(comparePlayers)
    .map((p) => ({ id: p.id, label: playerLabel(p) }));

  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-50 via-green-50 to-blue-50">
      <div className="mx-auto max-w-2xl p-6">
        <div className="mb-6 rounded-2xl bg-gradient-to-r from-green-600 to-blue-600 p-6 text-white shadow-2xl">
          <Link href={`/teams/${teamId}`} className="text-sm text-green-100 underline">
            ← {team.name}
          </Link>
          <h1 className="mt-2 text-3xl font-bold">Members</h1>
          <p className="mt-1 text-sm text-green-100">
            Invite coaches, stat keepers, players and parents.
          </p>
        </div>
        <MembersManager
          teamId={teamId}
          myUserId={user.id}
          myRole={role}
          members={members}
          invites={invites}
        />
        <PlayerLinksManager members={members} links={links} playerLabels={playerLabels} roster={roster} />
      </div>
    </main>
  );
}
