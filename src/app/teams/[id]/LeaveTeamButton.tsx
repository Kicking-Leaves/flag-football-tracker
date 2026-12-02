"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { removeMember } from "@/lib/db";

export default function LeaveTeamButton({
  teamId,
  userId,
  fan = false,
}: {
  teamId: string;
  userId: string;
  /** Fans unfollow, and can follow again from the home page. */
  fan?: boolean;
}) {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function leave() {
    const question = fan
      ? "Unfollow this team? You can follow it again from the home page."
      : "Leave this team? You'll need a new invite to rejoin.";
    if (!confirm(question)) return;
    setLeaving(true);
    setError(null);
    try {
      await removeMember(createClient(), teamId, userId);
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't leave the team.");
      setLeaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={leave}
        disabled={leaving}
        className="text-sm font-semibold text-gray-500 underline disabled:opacity-50"
      >
        {leaving ? (fan ? "Unfollowing…" : "Leaving…") : fan ? "Unfollow team" : "Leave team"}
      </button>
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </>
  );
}
