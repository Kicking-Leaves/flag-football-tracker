"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { addPlayerLink, approvePlayerLink, removePlayerLink, type PlayerLink, type TeamMember } from "@/lib/db";
import { ROLE_LABELS } from "@/lib/permissions";

/**
 * Admins and coaches: approve "My player" requests and link parents and
 * players to roster entries.
 */
export default function PlayerLinksManager({
  members,
  links,
  playerLabels,
  roster,
}: {
  members: TeamMember[];
  links: PlayerLink[];
  /** Label for every roster entry a link might point at. */
  playerLabels: Record<string, string>;
  /** This season's roster, to link to. */
  roster: { id: string; label: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});

  const email = new Map(members.map((m) => [m.user_id, m.email]));
  const pending = links.filter((l) => l.status === "pending");
  // Parents and players first, then anyone else who has a link.
  const people = members.filter(
    (m) => m.role === "parent" || m.role === "player" || links.some((l) => l.user_id === m.user_id),
  );

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (err) {
      setError((err as { message?: string })?.message ?? "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  const label = (l: PlayerLink) => playerLabels[l.player_id] ?? "Player from another season";
  const relationText = (l: PlayerLink) => (l.relation === "self" ? "are" : "are a parent of");

  return (
    <section id="player-links" className="mt-6 rounded-2xl bg-white p-5 shadow">
      <h2 className="font-bold text-gray-800">Player links</h2>
      <p className="mb-4 text-sm text-gray-600">
        Linking a parent or player to a roster entry gives them a &ldquo;My player&rdquo; shortcut. It doesn&apos;t change
        what they can see.
      </p>

      {pending.length > 0 && (
        <div className="mb-5 space-y-2">
          <p className="text-xs font-bold uppercase tracking-wide text-amber-700">Waiting for approval</p>
          {pending.map((l) => (
            <div key={l.id} className="rounded-xl bg-amber-50 p-3">
              <p className="text-sm">
                <span className="font-semibold">{email.get(l.user_id) ?? "A member"}</span> says they {relationText(l)}{" "}
                <span className="font-semibold">{label(l)}</span>
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => run(l.id, () => removePlayerLink(createClient(), l.id))}
                  className="rounded-lg bg-gray-200 py-2 text-sm font-bold text-gray-700"
                >
                  Decline
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => run(l.id, () => approvePlayerLink(createClient(), l.id))}
                  className="rounded-lg bg-green-600 py-2 text-sm font-bold text-white"
                >
                  {busy === l.id ? "Saving…" : "Approve"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {people.length === 0 ? (
        <p className="text-sm text-gray-500">No parents or players have joined yet. Invite them above.</p>
      ) : (
        <ul className="space-y-3">
          {people.map((m) => {
            const mine = links.filter((l) => l.user_id === m.user_id && l.status === "approved");
            const taken = new Set(links.filter((l) => l.user_id === m.user_id).map((l) => l.player_id));
            const options = roster.filter((p) => !taken.has(p.id));
            const pick = picks[m.user_id] ?? "";
            return (
              <li key={m.user_id} className="rounded-xl bg-gray-50 p-3">
                <p className="truncate text-sm font-semibold">
                  {m.email} <span className="font-normal text-gray-500">· {ROLE_LABELS[m.role]}</span>
                </p>
                {mine.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {mine.map((l) => (
                      <span key={l.id} className="flex items-center gap-1 rounded-full bg-white px-3 py-1 text-sm shadow-sm">
                        {l.relation === "self" ? "Is " : ""}
                        {label(l)}
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => {
                            if (confirm(`Unlink ${label(l)} from ${m.email}?`)) {
                              void run(l.id, () => removePlayerLink(createClient(), l.id));
                            }
                          }}
                          aria-label={`Unlink ${label(l)}`}
                          className="ml-1 text-gray-400 hover:text-red-600"
                        >
                          ✕
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {options.length > 0 && (
                  <div className="mt-2 flex gap-2">
                    <select
                      value={pick}
                      onChange={(e) => setPicks((p) => ({ ...p, [m.user_id]: e.target.value }))}
                      className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm"
                      aria-label={`Link a player to ${m.email}`}
                    >
                      <option value="">Link a player…</option>
                      {options.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!pick || busy !== null}
                      onClick={() =>
                        run(`add-${m.user_id}`, async () => {
                          await addPlayerLink(createClient(), {
                            playerId: pick,
                            userId: m.user_id,
                            relation: m.role === "player" ? "self" : "parent",
                            approved: true,
                          });
                          setPicks((p) => ({ ...p, [m.user_id]: "" }));
                        })
                      }
                      className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
                    >
                      Link
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
    </section>
  );
}
