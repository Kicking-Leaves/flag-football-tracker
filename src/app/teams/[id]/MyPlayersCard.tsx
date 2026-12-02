"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { addPlayerLink, removePlayerLink, type PlayerLinkRelation } from "@/lib/db";

export interface MyPlayerLinkView {
  id: string;
  playerId: string;
  label: string;
  relation: PlayerLinkRelation;
  pending: boolean;
}

/**
 * "My players": your linked players with shortcuts to their pages, and a way
 * to add one. Parents and players ask (a coach approves); admins and coaches
 * link themselves directly.
 */
export default function MyPlayersCard({
  teamId,
  userId,
  isPlayer,
  isStaff,
  links,
  roster,
}: {
  teamId: string;
  userId: string;
  /** The account's team role is "player": default to "This is me". */
  isPlayer: boolean;
  /** Admins and coaches: links are approved right away. */
  isStaff: boolean;
  links: MyPlayerLinkView[];
  /** This season's roster to pick from. */
  roster: { id: string; label: string }[];
}) {
  const router = useRouter();
  const linked = new Set(links.map((l) => l.playerId));
  const options = roster.filter((p) => !linked.has(p.id));
  const [adding, setAdding] = useState(links.length === 0 && !isStaff);
  const [playerId, setPlayerId] = useState("");
  const [relation, setRelation] = useState<PlayerLinkRelation>(isPlayer ? "self" : "parent");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    if (!playerId) return;
    setBusy(true);
    setError(null);
    try {
      await addPlayerLink(createClient(), { playerId, userId, relation, approved: isStaff });
      setPlayerId("");
      setAdding(false);
      router.refresh();
    } catch (err) {
      setError((err as { message?: string })?.message ?? "Couldn't add that player.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(link: MyPlayerLinkView) {
    if (!confirm(`Remove ${link.label} from your players?`)) return;
    setBusy(true);
    setError(null);
    try {
      await removePlayerLink(createClient(), link.id);
      router.refresh();
    } catch (err) {
      setError((err as { message?: string })?.message ?? "Couldn't remove that link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mb-6 rounded-2xl bg-white p-5 shadow">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-bold text-gray-800">{links.length === 1 ? "My player" : "My players"}</h2>
        {!adding && options.length > 0 && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="rounded-lg bg-blue-100 px-3 py-1.5 text-sm font-bold text-blue-700"
          >
            + Add
          </button>
        )}
      </div>

      {links.length > 0 && (
        <ul className="mb-3 space-y-2">
          {links.map((l) => (
            <li key={l.id} className="flex items-center gap-2">
              {l.pending ? (
                <div className="min-w-0 flex-1 rounded-xl bg-gray-100 px-4 py-3">
                  <p className="truncate font-bold text-gray-700">{l.label}</p>
                  <p className="text-xs text-amber-700">Waiting for a coach to approve</p>
                </div>
              ) : (
                <Link
                  href={`/teams/${teamId}/players/${l.playerId}`}
                  className="min-w-0 flex-1 rounded-xl bg-gradient-to-r from-green-500 to-blue-500 px-4 py-3 text-white shadow"
                >
                  <p className="truncate font-bold">{l.label} →</p>
                  <p className="text-xs text-green-50">
                    {l.relation === "self" ? "You" : "Stats, game log and plays"}
                  </p>
                </Link>
              )}
              <button
                type="button"
                onClick={() => remove(l)}
                disabled={busy}
                aria-label={`Remove ${l.label}`}
                className="rounded-lg px-2 py-2 text-gray-400 hover:text-red-600"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <div className="space-y-2">
          {links.length === 0 && (
            <p className="text-sm text-gray-600">
              Pick your player to get a shortcut to their stats, game log and plays.
              {!isStaff && " A coach approves it."}
            </p>
          )}
          {options.length === 0 ? (
            <p className="text-sm text-gray-500">No players on this season&apos;s roster yet.</p>
          ) : (
            <>
              <select
                value={playerId}
                onChange={(e) => setPlayerId(e.target.value)}
                className="w-full rounded-xl border-2 border-gray-300 px-3 py-3 font-semibold"
                aria-label="Player"
              >
                <option value="">Choose a player…</option>
                {options.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2 text-sm">
                {(["parent", "self"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRelation(r)}
                    className={`rounded-lg py-2 font-bold ${relation === r ? "bg-gray-800 text-white" : "bg-gray-100 text-gray-700"}`}
                  >
                    {r === "parent" ? "My child" : "This is me"}
                  </button>
                ))}
              </div>
              <div className={`grid gap-2 ${links.length ? "grid-cols-2" : ""}`}>
                {links.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAdding(false)}
                    className="rounded-lg bg-gray-200 py-3 font-bold text-gray-700"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="button"
                  onClick={add}
                  disabled={busy || !playerId}
                  className="rounded-lg bg-blue-600 py-3 font-bold text-white disabled:opacity-50"
                >
                  {busy ? "Saving…" : isStaff ? "Add" : "Ask to link"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </section>
  );
}
