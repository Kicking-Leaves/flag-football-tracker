"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { createPlayer, getPlayers, getSchoolInSeasonPlayers, type RosterEntryWithTeam } from "@/lib/db";
import { comparePlayers, playerLabel, type Player, type RosterEntry } from "@/lib/types";

interface AddPlayerToGameProps {
  teamId: string;
  /** The game's season; call-ups and new players join its roster. */
  seasonId: string | null;
  schoolId: string | null;
  /** Who is already playing in this game. */
  gameRoster: RosterEntry[];
  /** Admins and coaches can add to the season roster; stat keepers can't. */
  canEditRoster: boolean;
  onAdd: (player: RosterEntry) => void;
  onClose: () => void;
}

type Tab = "school" | "season" | "new";

/**
 * Add a player to a game in progress: someone called up from another of the
 * school's teams (the default), a player on this season's roster who wasn't
 * checked "Playing today", or a brand-new player.
 */
export default function AddPlayerToGame({
  teamId,
  seasonId,
  schoolId,
  gameRoster,
  canEditRoster,
  onAdd,
  onClose,
}: AddPlayerToGameProps) {
  const supabase = useMemo(() => createClient(), []);
  const [loading, setLoading] = useState(true);
  const [seasonPlayers, setSeasonPlayers] = useState<Player[]>([]);
  const [schoolPlayers, setSchoolPlayers] = useState<RosterEntryWithTeam[]>([]);
  const [tab, setTab] = useState<Tab>(canEditRoster && schoolId ? "school" : "season");
  const [picked, setPicked] = useState<RosterEntryWithTeam | null>(null);
  const [number, setNumber] = useState("");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [season, school] = await Promise.all([
          getPlayers(supabase, teamId, seasonId),
          canEditRoster && schoolId ? getSchoolInSeasonPlayers(supabase, schoolId, teamId) : Promise.resolve([]),
        ]);
        if (cancelled) return;
        setSeasonPlayers(season);
        setSchoolPlayers(school);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Couldn't load players");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, teamId, seasonId, schoolId, canEditRoster]);

  const inGame = useMemo(() => new Set(gameRoster.map((p) => p.id)), [gameRoster]);
  const notPlaying = seasonPlayers.filter((p) => p.active !== false && !inGame.has(p.id)).sort(comparePlayers);
  // Already on this season's roster (same athlete): add them from "This season" instead.
  const onSeason = new Set(seasonPlayers.map((p) => p.athlete_id).filter(Boolean));
  const callUps = schoolPlayers
    .filter((p) => !p.athlete_id || !onSeason.has(p.athlete_id))
    .filter((p) => !seasonPlayers.some((s) => s.name.trim().toLowerCase() === p.name.trim().toLowerCase()))
    .sort((a, b) => a.team_name.localeCompare(b.team_name) || comparePlayers(a, b));
  const usedNumbers = new Set(seasonPlayers.map((p) => p.number).filter(Boolean));

  function add(p: { id: string; name: string; number: string | null }) {
    onAdd({ id: p.id, name: p.name, number: p.number ?? "" });
    onClose();
  }

  async function callUp() {
    if (!picked) return;
    setSaving(true);
    setError(null);
    try {
      const created = await createPlayer(supabase, teamId, seasonId, picked.name, number.trim(), {
        athlete_id: picked.athlete_id ?? undefined,
        graduation_year: picked.graduation_year ?? null,
        position_offense: picked.position_offense ?? null,
        position_defense: picked.position_defense ?? null,
      });
      add(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add player");
      setSaving(false);
    }
  }

  async function addNew(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const created = await createPlayer(supabase, teamId, seasonId, name.trim(), number.trim());
      add(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add player");
      setSaving(false);
    }
  }

  const tabs: { key: Tab; label: string }[] = [
    ...(canEditRoster && schoolId ? [{ key: "school" as Tab, label: "Other teams" }] : []),
    { key: "season", label: "This roster" },
    ...(canEditRoster ? [{ key: "new" as Tab, label: "New player" }] : []),
  ];

  const numberTaken = number.trim() !== "" && usedNumbers.has(number.trim());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <h3 className="mb-1 text-2xl font-bold">Add player</h3>
        <p className="mb-4 text-sm text-gray-600">
          Adds them to this game so plays can credit them.
          {canEditRoster ? " Call-ups and new players also join this season's roster." : ""}
        </p>

        {tabs.length > 1 && (
          <div className={`mb-4 grid gap-2 ${tabs.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setTab(t.key);
                  setPicked(null);
                  setNumber("");
                  setError(null);
                }}
                className={`rounded-xl py-2 text-sm font-bold ${
                  tab === t.key ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-700"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <p className="py-6 text-center text-gray-500">Loading players…</p>
        ) : tab === "school" ? (
          picked ? (
            <div>
              <p className="mb-2 font-bold">
                {picked.name} <span className="font-normal text-gray-500">from {picked.team_name}</span>
              </p>
              <label className="mb-1 block text-sm font-bold text-gray-700" htmlFor="callup-number">
                Number in this game
              </label>
              <input
                id="callup-number"
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                inputMode="numeric"
                className="w-full rounded-xl border-2 border-gray-300 px-4 py-3 text-center text-xl font-bold"
              />
              {numberTaken && (
                <p className="mt-1 text-sm text-amber-700">#{number.trim()} is already on this roster.</p>
              )}
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPicked(null)}
                  className="rounded-xl bg-gray-200 py-3 font-bold text-gray-700"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={callUp}
                  disabled={saving}
                  className="rounded-xl bg-green-600 py-3 font-bold text-white disabled:opacity-50"
                >
                  {saving ? "Adding…" : "Add to game"}
                </button>
              </div>
            </div>
          ) : callUps.length === 0 ? (
            <p className="py-4 text-center text-gray-500">No other in-season players at this school.</p>
          ) : (
            <PlayerList
              groups={groupBy(callUps, (p) => p.team_name)}
              onPick={(p) => {
                setPicked(p);
                setNumber(p.number ?? "");
              }}
            />
          )
        ) : tab === "season" ? (
          notPlaying.length === 0 ? (
            <p className="py-4 text-center text-gray-500">Everyone on this season&apos;s roster is already in the game.</p>
          ) : (
            <PlayerList groups={[["Not checked “Playing today”", notPlaying]]} onPick={add} />
          )
        ) : (
          <form onSubmit={addNew} className="space-y-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Name"
              autoFocus
              className="w-full rounded-xl border-2 border-gray-300 px-4 py-3 font-semibold"
              aria-label="Name"
            />
            <input
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              placeholder="#"
              inputMode="numeric"
              className="w-full rounded-xl border-2 border-gray-300 px-4 py-3 font-semibold"
              aria-label="Number"
            />
            {numberTaken && <p className="text-sm text-amber-700">#{number.trim()} is already on this roster.</p>}
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="w-full rounded-xl bg-green-600 py-3 font-bold text-white disabled:opacity-50"
            >
              {saving ? "Adding…" : "Add to roster and game"}
            </button>
          </form>
        )}

        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        {!canEditRoster && (
          <p className="mt-3 text-xs text-gray-500">
            A coach or admin can add players from other teams or new players.
          </p>
        )}

        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-xl bg-gray-200 py-3 font-bold text-gray-700"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function groupBy<T>(items: T[], key: (item: T) => string): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    out.set(k, [...(out.get(k) ?? []), item]);
  }
  return [...out.entries()];
}

function PlayerList<T extends { id: string; name: string; number: string | null }>({
  groups,
  onPick,
}: {
  groups: [string, T[]][];
  onPick: (p: T) => void;
}) {
  return (
    <div className="max-h-80 space-y-3 overflow-y-auto">
      {groups.map(([label, players]) => (
        <div key={label}>
          <p className="mb-1 text-xs font-bold uppercase tracking-wide text-gray-500">{label}</p>
          <div className="space-y-1">
            {players.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onPick(p)}
                className="block w-full rounded-xl bg-gray-100 px-4 py-3 text-left font-semibold hover:bg-blue-50"
              >
                {playerLabel(p)}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
