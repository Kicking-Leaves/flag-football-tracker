import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getGame, getMyTeamRole, getTeam } from "@/lib/db";
import FollowLatest from "@/components/game/FollowLatest";
import { can } from "@/lib/permissions";
import PlaysEditor from "./PlaysEditor";
import LiveRefresh from "@/components/game/LiveRefresh";

export const dynamic = "force-dynamic";

export default async function PlayByPlayPage({
  params,
}: {
  params: Promise<{ id: string; gid: string }>;
}) {
  const { id: teamId, gid: gameId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const [team, game, role] = await Promise.all([
    getTeam(supabase, teamId),
    getGame(supabase, gameId),
    getMyTeamRole(supabase, teamId, user.id),
  ]);
  if (!team || !game || !role) notFound();
  if (game.team_id !== teamId) notFound();
  const canScore = can(role, "scoreGame");
  const live = game.status === "in_progress";
  const backHref = game.season_id ? `/teams/${teamId}/seasons/${game.season_id}` : `/teams/${teamId}`;

  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-50 via-green-50 to-blue-50 pb-16">
      <div className="mx-auto max-w-2xl p-4">
        <Link href={backHref} className="text-sm text-blue-600 underline">
          ← {game.season_id ? "Season" : team.name}
        </Link>
        <div className="mb-4 mt-2 rounded-2xl bg-gradient-to-r from-purple-600 to-blue-600 p-5 text-white shadow-xl">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold">Play-by-play</h1>
              <p className="text-purple-100">
                {team.name} vs {game.opponent_name} · {new Date(game.game_date).toLocaleDateString()}
              </p>
            </div>
            <p className="shrink-0 text-3xl font-bold tabular-nums">
              {game.game_data.score?.team ?? 0} - {game.game_data.score?.opponent ?? 0}
            </p>
          </div>
          {live && <LiveRefresh className="mt-1 text-purple-100" />}
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href={`/teams/${teamId}/games/${gameId}/stats`}
              className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-purple-700 shadow"
            >
              Game stats
            </Link>
            {canScore && live && (
              <Link
                href={`/teams/${teamId}/games/${gameId}`}
                className="rounded-xl bg-white/20 px-4 py-2 text-sm font-bold text-white shadow"
              >
                Score game
              </Link>
            )}
          </div>
        </div>
        {canScore && game.status === "in_progress" && (
          <p className="mb-4 rounded-xl bg-yellow-50 p-3 text-sm text-yellow-900">
            This game is being scored. To fix a play, use <strong>Plays</strong> on the{" "}
            <Link href={`/teams/${teamId}/games/${gameId}`} className="underline">
              scoring screen
            </Link>{" "}
            so your edit doesn&apos;t collide with live scoring.
          </p>
        )}
        <PlaysEditor
          gameId={gameId}
          teamName={team.name}
          opponentName={game.opponent_name}
          initialState={game.game_data}
          canEdit={canScore && game.status === "completed"}
        />
        {live && <FollowLatest count={game.game_data.plays?.length ?? 0} />}
      </div>
    </main>
  );
}
