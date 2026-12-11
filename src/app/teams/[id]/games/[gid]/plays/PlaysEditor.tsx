"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { saveGameState } from "@/lib/db";
import { rebuildGame } from "@/lib/game-engine";
import { keepFilmTimes } from "@/lib/film/sync";
import PlayByPlay from "@/components/game/PlayByPlay";
import type { GameState, Play } from "@/lib/types";

/** Play-by-play for a finished game: edits rebuild the score and stats and save. */
export default function PlaysEditor({
  gameId,
  teamName,
  opponentName,
  initialState,
  canEdit,
}: {
  gameId: string;
  teamName: string;
  opponentName: string;
  initialState: GameState;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState(initialState);

  async function onChange(entries: Play[]) {
    const supabase = createClient();
    // A coach may have set snaps on film (on another device) since this page
    // loaded; don't overwrite them.
    const { data } = await supabase.from("rr_games").select("game_data").eq("id", gameId).single();
    const saved = (data?.game_data as GameState | null)?.plays ?? [];
    const next = rebuildGame(state, keepFilmTimes(entries, saved));
    await saveGameState(supabase, gameId, next);
    setState(next);
    router.refresh();
  }

  return (
    <PlayByPlay
      // Read-only views follow the server's copy, which refreshes during a live game.
      state={canEdit ? state : initialState}
      teamName={teamName}
      opponentName={opponentName}
      canEdit={canEdit}
      onChange={onChange}
    />
  );
}
