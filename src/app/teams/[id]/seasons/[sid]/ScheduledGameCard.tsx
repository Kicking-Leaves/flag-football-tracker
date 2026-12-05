"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { deleteGame, updateScheduledGame } from "@/lib/db";
import { gameDateFromInput, localDateInput } from "@/lib/dates";
import { GAME_TYPES, GAME_TYPE_LABELS, type GameType } from "@/lib/types";

const HOLD_MS = 500;

/**
 * An upcoming game. Press and hold (or right-click) to change its opponent,
 * date or type, or to delete it.
 */
export default function ScheduledGameCard({
  game,
  canEdit,
  canDelete,
  children,
}: {
  game: { id: string; opponent_name: string; game_date: string; game_type?: GameType };
  canEdit: boolean;
  canDelete: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pressing, setPressing] = useState(false);
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);

  const cancel = () => {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = null;
    setPressing(false);
  };

  // Links and buttons on the card keep their own tap.
  const onControl = (target: EventTarget) => target instanceof Element && !!target.closest("a,button");

  return (
    <>
      <div
        className={`rounded-xl bg-white p-5 shadow-lg transition select-none [-webkit-touch-callout:none] ${
          pressing ? "scale-[0.98] bg-gray-50" : ""
        }`}
        onPointerDown={(e) => {
          if (!canEdit || e.button !== 0 || onControl(e.target)) return;
          setPressing(true);
          hold.current = {
            x: e.clientX,
            y: e.clientY,
            timer: setTimeout(() => {
              hold.current = null;
              setPressing(false);
              navigator.vibrate?.(15);
              setOpen(true);
            }, HOLD_MS),
          };
        }}
        onPointerMove={(e) => {
          const h = hold.current;
          if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) cancel();
        }}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onPointerCancel={cancel}
        onContextMenu={(e) => {
          if (!canEdit || onControl(e.target)) return;
          e.preventDefault();
          cancel();
          setOpen(true);
        }}
      >
        {children}
      </div>
      {open && <EditGameSheet game={game} canDelete={canDelete} onClose={() => setOpen(false)} />}
    </>
  );
}

function EditGameSheet({
  game,
  canDelete,
  onClose,
}: {
  game: { id: string; opponent_name: string; game_date: string; game_type?: GameType };
  canDelete: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [opponent, setOpponent] = useState(game.opponent_name);
  const [date, setDate] = useState(() => localDateInput(new Date(game.game_date)));
  const [type, setType] = useState<GameType>(game.game_type ?? "regular");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onClose();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  }

  const save = () =>
    run(() =>
      updateScheduledGame(createClient(), game.id, {
        opponentName: opponent.trim(),
        gameDate: gameDateFromInput(date),
        gameType: type,
      }),
    );
  const remove = () => run(() => deleteGame(createClient(), game.id));

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center"
      onClick={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Edit game vs ${game.opponent_name}`}
        className="w-full max-w-md space-y-4 rounded-t-2xl bg-white p-6 shadow-2xl sm:rounded-2xl"
      >
        {confirmDelete ? (
          <>
            <h2 className="text-xl font-bold text-gray-900">Delete the game vs {game.opponent_name}?</h2>
            <p className="text-sm text-gray-600">It comes off the schedule. This can&apos;t be undone.</p>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
                className="rounded-xl bg-gray-200 py-3 font-bold text-gray-700"
              >
                Keep it
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={remove}
                className="rounded-xl bg-red-600 py-3 font-bold text-white disabled:opacity-50"
              >
                {busy ? "Deleting…" : "Delete game"}
              </button>
            </div>
          </>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (opponent.trim() && date) void save();
            }}
          >
            <h2 className="text-xl font-bold text-gray-900">Edit game</h2>
            <label className="block">
              <span className="mb-1 block text-sm font-bold text-gray-700">Opponent</span>
              <input
                type="text"
                required
                value={opponent}
                onChange={(e) => setOpponent(e.target.value)}
                className="w-full rounded-xl border-2 border-gray-300 px-4 py-3 font-semibold focus:border-blue-500 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-bold text-gray-700">Game date</span>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-xl border-2 border-gray-300 px-4 py-3 font-semibold focus:border-blue-500 focus:outline-none"
              />
            </label>
            <div>
              <span className="mb-1 block text-sm font-bold text-gray-700">Game type</span>
              <div className="grid grid-cols-2 gap-2">
                {GAME_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setType(t)}
                    className={`rounded-xl px-1 py-2.5 text-sm font-bold ${
                      type === t ? "bg-purple-600 text-white shadow" : "bg-gray-100 text-gray-700"
                    }`}
                  >
                    {GAME_TYPE_LABELS[t]}
                  </button>
                ))}
              </div>
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="rounded-xl bg-gray-200 py-3 font-bold text-gray-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || !opponent.trim() || !date}
                className="rounded-xl bg-green-600 py-3 font-bold text-white disabled:opacity-50"
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
            {canDelete && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
                className="block w-full py-1 text-sm font-semibold text-red-600 underline"
              >
                Delete this game
              </button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
