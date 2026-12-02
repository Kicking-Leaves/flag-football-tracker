"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { followTeam, type FollowableTeam } from "@/lib/db";

/** Other teams at your school: follow one to see its games, stats and film as a fan. */
export default function FollowTeamsCard({ teams }: { teams: FollowableTeam[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function follow(t: FollowableTeam) {
    setBusy(t.team_id);
    setError(null);
    try {
      await followTeam(createClient(), t.team_id);
      router.refresh();
    } catch (err) {
      setError((err as { message?: string })?.message ?? "Couldn't follow that team.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mt-8 rounded-2xl bg-white p-5 shadow">
      <h2 className="text-lg font-bold text-gray-800">Follow more teams</h2>
      <p className="mb-3 text-sm text-gray-600">
        Follow your school&apos;s other teams as a fan to see their games, stats and film.
      </p>
      <ul className="space-y-2">
        {teams.map((t) => (
          <li key={t.team_id} className="flex items-center justify-between gap-3 rounded-xl bg-gray-50 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate font-bold text-gray-800">{t.team_name}</p>
              <p className="truncate text-xs text-gray-500">{t.school_name}</p>
            </div>
            <button
              type="button"
              onClick={() => follow(t)}
              disabled={busy !== null}
              className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {busy === t.team_id ? "Following…" : "Follow"}
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </section>
  );
}
