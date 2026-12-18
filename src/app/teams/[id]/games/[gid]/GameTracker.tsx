"use client";

import OverlayLinkCard from "@/components/overlay/OverlayLinkCard";
import { useCallback, useMemo, useRef, useState } from "react";
import { useHydrated } from "@/hooks/useHydrated";
import { useBottomBarRepair } from "@/hooks/useBottomBarRepair";
import { useLeaveGuard } from "@/hooks/useLeaveGuard";
import { readDraft, situationStamp, writeDraft } from "@/lib/draft";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { saveGameState, deleteGame } from "@/lib/db";
import { useGameReducer } from "@/hooks/useGameReducer";
import Scoreboard from "@/components/game/Scoreboard";
import PlayEntry from "@/components/game/PlayEntry";
import PointAfterEntry from "@/components/game/PointAfterEntry";
import PenaltyEntry from "@/components/game/PenaltyEntry";
import InterceptionDialog from "@/components/game/InterceptionDialog";
import OvertimeSetupDialog from "@/components/game/OvertimeSetupDialog";
import OvertimeConversionEntry from "@/components/game/OvertimeConversionEntry";
import InGameStatsPanel from "@/components/game/InGameStatsPanel";
import PlayByPlay from "@/components/game/PlayByPlay";
import { keepFilmTimes } from "@/lib/film/sync";
import { canHavePlayPenalty, shortPlayLabel } from "@/lib/csv";
import SpotEditor from "@/components/game/SpotEditor";
import LogSnap from "@/components/game/LogSnap";
import { awaitingPointAfter, lastScoringCheckEntry, localIsoTimestamp, MIDFIELD, onsideAvailable, secondHalfReceiver, type OnsideOutcome } from "@/lib/game-engine";
import YardStepper from "@/components/game/YardStepper";
import AddPlayerToGame from "@/components/game/AddPlayerToGame";
import type { GameState, Possession } from "@/lib/types";

interface GameTrackerProps {
  teamId: string;
  gameId: string;
  teamName: string;
  /** The game's season page (or the team page for games without one). */
  backHref: string;
  opponentName: string;
  gameDate: string;
  overlayToken: string | null;
  teamOverlayToken: string | null;
  /** Admin/Coach: can issue a new team overlay link. */
  canResetOverlay: boolean;
  initialState: GameState;
  /** Admins and coaches can delete games; stat keepers can't. */
  canDelete: boolean;
  seasonId: string | null;
  schoolId: string | null;
  /** Admins and coaches can add call-ups and new players to the season roster. */
  canEditRoster: boolean;
}

type Mode = "normal" | "pointAfter" | "penalty";

export default function GameTracker({
  teamId,
  gameId,
  teamName,
  backHref,
  opponentName,
  overlayToken,
  teamOverlayToken,
  canResetOverlay,
  initialState,
  canDelete,
  seasonId,
  schoolId,
  canEditRoster,
}: GameTrackerProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const persistState = useCallback(
    async (next: GameState) => {
      await saveGameState(supabase, gameId, next);
    },
    [supabase, gameId],
  );

  const game = useGameReducer(initialState, { onSave: persistState });
  const { state } = game;

  // Player-side touchdown detection. After a TD, the engine keeps the field
  // state put; we surface a "Point After" mode to the user.
  const lastPlay = lastScoringCheckEntry(state.plays);
  const needsPointAfter = awaitingPointAfter(state);

  const [mode, setMode] = useState<Mode>("normal");
  const [showSettings, setShowSettings] = useState(false);
  const [showEndHalfDialog, setShowEndHalfDialog] = useState(false);
  // Onside play card: Succeeded opens the downed-at spot picker.
  const [onsideSucceeded, setOnsideSucceeded] = useState(false);
  const [onsideSpot, setOnsideSpot] = useState(MIDFIELD);
  const [endHalfReceiver, setEndHalfReceiver] = useState<Possession>("team");
  const [showUndoConfirm, setShowUndoConfirm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showStatsPanel, setShowStatsPanel] = useState(false);
  const [showPlays, setShowPlays] = useState(false);
  const [showSpot, setShowSpot] = useState(false);
  const [showAddPlayer, setShowAddPlayer] = useState(false);
  // Log Snap: saved with the next play, try or penalty, then cleared.
  const [snapState, setSnapState] = useState<string | null | undefined>(undefined);
  // Kept on the device too, like the half-entered play: until it's set or
  // cleared here, what was saved for this moment of the game.
  const hydrated = useHydrated();
  const snapKey = `rr-snap:${gameId}`;
  const stamp = situationStamp(state);
  const savedSnap = hydrated ? readDraft<string>(snapKey, stamp) : null;
  const snapAt = snapState === undefined ? savedSnap : snapState;
  function setSnapAt(v: string | null) {
    setSnapState(v);
    writeDraft(snapKey, situationStamp(state), v);
  }

  // Leaving mid-game asks first (recorded plays are already saved).
  const bottomBar = useRef<HTMLDivElement>(null);
  useBottomBarRepair(bottomBar, !state.completed);
  useLeaveGuard(
    !state.completed && state.plays.length > 0,
    "Leave the live game? Every recorded play is saved, and a play you're partway through will still be here when you come back.",
  );

  function takeSnap(): { snapAt?: string } {
    const s = snapAt;
    setSnapAt(null);
    return s ? { snapAt: s } : {};
  }

  // Active mode resolves to pointAfter if a TD just happened (unless a flag
  // on the scoring play is being logged).
  const activeMode: Mode = needsPointAfter && mode !== "penalty" ? "pointAfter" : mode;
  // The last snap, which a foul can be logged on.
  const lastIndex = state.plays.length - 1;
  const lastEntry = state.plays[lastIndex];
  const penaltyPlay =
    canHavePlayPenalty(lastEntry) && !lastEntry.playPenalty
      ? { entry: lastEntry, label: shortPlayLabel(state.plays, lastIndex) }
      : null;
  // After a pick-six or fumble return TD the scoring (defending) team tries the point after.
  const possessionAtTD: "team" | "opponent" = lastPlay?.interceptionReturnTD || lastPlay?.fumbleReturnTD
    ? state.possession
    : (lastPlay?.possession ?? state.possession);

  function handleEndGame() {
    if (state.half === 1) {
      // Default to whoever didn't start the game with the ball; still changeable.
      setEndHalfReceiver(secondHalfReceiver(state));
      setShowEndHalfDialog(true);
      return;
    }

    // If tied at end of regulation → enter OT setup.
    if (state.half === 2 && state.score.team === state.score.opponent) {
      game.triggerOTSetup();
      return;
    }

    // Otherwise mark completed.
    game.markCompleted();
    router.push(`/teams/${teamId}/games/${gameId}/stats`);
  }

  async function handleDeleteGame() {
    try {
      await deleteGame(supabase, gameId);
      router.push(backHref);
      router.refresh();
    } catch (err) {
      console.error(err);
      alert("Failed to delete game.");
    }
  }

  const roster = state.roster ?? [];

  // After logging something, jump back to the scoreboard so the scorer sees
  // the new down and is ready for the next play.
  // The form resets after a submit and changes height, and Safari holds the
  // focused button in place when that happens, cancelling a scroll already
  // under way. So let go of the button and jump (not animate, which iOS can
  // still interrupt) once the reset has drawn.
  function backToTop() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "instant" })),
    );
  }

  // Who could try a WIAA onside play now (the team that just scored, if behind or tied).
  const onsideScorer = onsideAvailable(state) ? (lastEntry?.possession ?? null) : null;

  // The down and spot only mean something while a regulation down is live.
  const canSetSpot =
    !state.completed &&
    !state.isOvertime &&
    !state.awaitingOvertimeSetup &&
    !state.awaitingOvertimeConversion &&
    !state.awaitingInterceptionInfo &&
    !needsPointAfter;

  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-50 via-green-50 to-blue-50 pb-28">
      <div className="mx-auto max-w-2xl p-4">
        <div className="mb-3 flex items-center justify-between">
          <Link
            href={backHref}
            className="text-sm text-blue-600 underline"
          >
            ← {teamName}
          </Link>
          {state.completed && (
            <span className="rounded-full bg-green-100 px-3 py-1 text-xs font-bold text-green-700">
              GAME COMPLETED
            </span>
          )}
        </div>

        <Scoreboard
          state={state}
          teamName={teamName}
          opponentName={opponentName}
        />

        {canSetSpot && (
          <button
            type="button"
            onClick={() => setShowSpot(true)}
            className="-mt-2 mb-4 w-full rounded-xl bg-amber-100 py-2 text-sm font-bold text-amber-900"
          >
            Change ball, down &amp; spot
          </button>
        )}

        {/* Pending dialogs / blocking states */}
        {state.awaitingOvertimeSetup && (
          <OvertimeSetupDialog
            teamName={teamName}
            opponentName={opponentName}
            onSelect={(first) => game.startOvertime(first)}
          />
        )}

        {state.awaitingInterceptionInfo && (
          <InterceptionDialog
            onSubmit={({ isTD, fieldPos }) => {
              game.handleInterception({ isTD, fieldPos });
              backToTop();
            }}
          />
        )}

        {!state.completed && !state.awaitingOvertimeSetup && !state.awaitingInterceptionInfo && (
          <LogSnap
            snapAt={snapAt}
            onLog={() => setSnapAt(localIsoTimestamp())}
            onClear={() => setSnapAt(null)}
          />
        )}

        {/* Overtime conversion is its own input mode. */}
        {state.awaitingOvertimeConversion ? (
          <OvertimeConversionEntry
            teamName={teamName}
            opponentName={opponentName}
            possession={state.possession}
            round={state.overtimeRound}
            onSubmit={(data) => {
              game.handleOTConversion({ ...data, ...takeSnap() });
              backToTop();
              if (state.completed) {
                router.push(`/teams/${teamId}/games/${gameId}/stats`);
              }
            }}
          />
        ) : state.completed ? (
          <div className="rounded-2xl bg-white p-8 text-center shadow-xl">
            <p className="mb-2 text-3xl font-bold text-gray-800">Final</p>
            <p className="mb-4 text-xl">
              {teamName} {state.score.team} - {opponentName}{" "}
              {state.score.opponent}
            </p>
            <Link
              href={`/teams/${teamId}/games/${gameId}/stats`}
              className="inline-block rounded-xl bg-purple-600 px-6 py-3 font-bold text-white shadow"
            >
              View Stats →
            </Link>
            <button
              type="button"
              onClick={() => setShowPlays(true)}
              className="mt-3 block w-full rounded-xl bg-gray-100 py-3 font-bold text-gray-700"
            >
              Play-by-play (view or edit)
            </button>
            <button
              type="button"
              onClick={() => setShowAddPlayer(true)}
              className="mt-3 block w-full rounded-xl bg-gray-100 py-3 font-bold text-gray-700"
            >
              + Add player
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirm("Reopen this game to correct plays? End the game again when you're done.")) {
                  game.reopenGame();
                }
              }}
              className="mt-4 block w-full text-sm font-semibold text-gray-600 underline"
            >
              Reopen game to edit stats
            </button>
          </div>
        ) : (
          <>
            {/* WIAA onside play: offered after the try to a trailing or tied scorer. */}
            {onsideScorer && (() => {
              const scorerName = onsideScorer === "team" ? teamName : opponentName;
              const otherName = onsideScorer === "team" ? opponentName : teamName;
              const done = (outcome: OnsideOutcome) => {
                game.recordOnside(onsideScorer, outcome);
                setOnsideSucceeded(false);
                setOnsideSpot(MIDFIELD);
                backToTop();
              };
              return (
                <div className="mb-4 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 shadow-xl">
                  <p className="font-bold text-amber-900">Onside play by {scorerName}?</p>
                  <p className="mt-1 text-sm text-amber-900">
                    Final two minutes, untimed down from {onsideScorer === "team" ? "our" : "their"} own 5: reach midfield
                    to keep the ball.
                  </p>
                  {!onsideSucceeded ? (
                    <>
                      <div className="mt-3 grid grid-cols-3 gap-2">
                        <button type="button" onClick={() => setOnsideSucceeded(true)} className="rounded-xl bg-green-600 py-3 font-bold text-white">
                          Succeeded
                        </button>
                        <button type="button" onClick={() => done({ result: "failed" })} className="rounded-xl bg-red-600 py-3 font-bold text-white">
                          Failed
                        </button>
                        <button type="button" onClick={() => done({ result: "intercepted" })} className="rounded-xl bg-blue-600 py-3 font-bold text-white">
                          Intercepted
                        </button>
                      </div>
                      <p className="mt-2 text-xs text-amber-800">
                        Failed: {otherName} ball at midfield. Intercepted: {otherName} ball where it&apos;s downed. No onside
                        play? Just log the next play.
                      </p>
                    </>
                  ) : (
                    <div className="mt-3">
                      <p className="mb-1 text-sm font-bold text-amber-900">
                        Downed at {onsideScorer === "team" ? "our" : "their"} own (25 is midfield)
                      </p>
                      <YardStepper value={onsideSpot} onChange={setOnsideSpot} min={MIDFIELD} max={49} label="Downed at" />
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => done({ result: "succeeded", spot: onsideSpot })}
                          className="rounded-xl bg-green-600 py-3 font-bold text-white"
                        >
                          1st down on the {onsideSpot}
                        </button>
                        <button
                          type="button"
                          onClick={() => done({ result: "succeeded", spot: onsideSpot, touchdown: true })}
                          className="rounded-xl bg-amber-500 py-3 font-bold text-white"
                        >
                          Touchdown
                        </button>
                      </div>
                      <button type="button" onClick={() => setOnsideSucceeded(false)} className="mt-2 text-sm font-semibold text-amber-900 underline">
                        Back
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Mode selector — hidden during forced point-after. */}
            {!needsPointAfter && (
              <div className="mb-4 rounded-2xl bg-white p-4 shadow-xl">
                <div className="grid grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() => setMode("normal")}
                    className={`rounded-xl px-2 py-4 text-sm font-bold leading-tight sm:text-base ${
                      activeMode === "normal"
                        ? "bg-blue-600 text-white"
                        : "bg-gray-100"
                    }`}
                  >
                    Regular Play
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("pointAfter")}
                    className={`rounded-xl px-2 py-4 text-sm font-bold leading-tight sm:text-base ${
                      activeMode === "pointAfter"
                        ? "bg-purple-600 text-white"
                        : "bg-gray-100"
                    }`}
                  >
                    Point After
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("penalty")}
                    className={`rounded-xl px-2 py-4 text-sm font-bold leading-tight sm:text-base ${
                      activeMode === "penalty"
                        ? "bg-red-600 text-white"
                        : "bg-gray-100"
                    }`}
                  >
                    Penalty
                  </button>
                </div>
              </div>
            )}

            <div className="mb-2 flex justify-end">
              <button
                type="button"
                onClick={() => setShowAddPlayer(true)}
                className="rounded-full bg-white px-4 py-2 text-sm font-bold text-blue-700 shadow"
              >
                + Add player
              </button>
            </div>

            {activeMode === "normal" && (
              <PlayEntry
                state={state}
                roster={roster}
                // Again once hydrated, to pick up a half-entered play saved on this device.
                key={hydrated ? "device" : "server"}
                draft={hydrated ? { key: `rr-play:${gameId}`, stamp } : undefined}
                onSubmit={(play) => {
                  game.addPlay({ ...play, ...takeSnap() });
                  backToTop();
                }}
              />
            )}
            {needsPointAfter && penaltyPlay && (
              <div className="mb-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => setMode(activeMode === "penalty" ? "normal" : "penalty")}
                  className="rounded-full bg-white px-4 py-2 text-sm font-bold text-red-700 shadow"
                >
                  {activeMode === "penalty" ? "← Back to the try" : "Flag on the scoring play?"}
                </button>
              </div>
            )}
            {activeMode === "pointAfter" && (
              <PointAfterEntry
                scoringTeam={possessionAtTD}
                roster={roster}
                onSubmit={(data) => {
                  game.recordPointAfter({ ...data, ...takeSnap() });
                  setMode("normal");
                  backToTop();
                }}
              />
            )}
            {activeMode === "penalty" && (
              <PenaltyEntry
                lineOfScrimmage={state.lineOfScrimmage}
                play={penaltyPlay}
                onSubmit={(data) => {
                  game.recordPenalty({ ...data, ...takeSnap() });
                  setMode("normal");
                  backToTop();
                }}
                onSubmitPlay={(penalty) => {
                  if (!penaltyPlay) return;
                  const entries = state.plays.slice();
                  entries[lastIndex] = { ...penaltyPlay.entry, playPenalty: penalty };
                  game.replaceEntries(entries);
                  setMode("normal");
                  backToTop();
                }}
              />
            )}
          </>
        )}
      </div>

      {/* Ball, down and spot by hand */}
      {showSpot && canSetSpot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="mb-1 text-2xl font-bold">Change ball, down &amp; spot</h3>
            <p className="mb-4 text-sm text-gray-600">
              Logged in the play-by-play; Undo takes it back.
            </p>
            <SpotEditor
              initial={{
                possession: state.possession,
                down: state.down,
                lineOfScrimmage: state.lineOfScrimmage,
                firstDownTarget: state.firstDownTarget,
              }}
              teamName={teamName}
              opponentName={opponentName}
              onCancel={() => setShowSpot(false)}
              onSave={(spot) => {
                game.setSpot(spot);
                setShowSpot(false);
                backToTop();
              }}
            />
          </div>
        </div>
      )}

      {/* End-half dialog */}
      {showEndHalfDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="mb-4 text-2xl font-bold">End 1st Half</h3>
            <p className="mb-6 text-lg">Which team receives the ball?</p>
            <div className="mb-4 space-y-3">
              <button
                type="button"
                onClick={() => setEndHalfReceiver("team")}
                className={`w-full rounded-xl py-4 text-lg font-bold ${
                  endHalfReceiver === "team"
                    ? "bg-green-600 text-white"
                    : "bg-gray-100"
                }`}
              >
                {teamName}
              </button>
              <button
                type="button"
                onClick={() => setEndHalfReceiver("opponent")}
                className={`w-full rounded-xl py-4 text-lg font-bold ${
                  endHalfReceiver === "opponent"
                    ? "bg-blue-600 text-white"
                    : "bg-gray-100"
                }`}
              >
                {opponentName}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setShowEndHalfDialog(false)}
                className="rounded-xl bg-gray-600 py-3 font-bold text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  game.endHalf(endHalfReceiver);
                  setShowEndHalfDialog(false);
                }}
                className="rounded-xl bg-orange-600 py-3 font-bold text-white"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {showAddPlayer && (
        <AddPlayerToGame
          teamId={teamId}
          seasonId={seasonId}
          schoolId={schoolId}
          gameRoster={roster}
          canEditRoster={canEditRoster}
          onAdd={game.addRosterPlayer}
          onClose={() => setShowAddPlayer(false)}
        />
      )}

      {/* Undo confirm */}
      {showUndoConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="mb-4 text-2xl font-bold text-orange-600">
              Undo last play?
            </h3>
            <p className="mb-6 text-lg">
              This will reverse all stats and restore the previous state.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setShowUndoConfirm(false)}
                className="rounded-xl bg-gray-600 py-4 font-bold text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  game.undoLastPlay();
                  setShowUndoConfirm(false);
                }}
                className="rounded-xl bg-orange-600 py-4 font-bold text-white"
              >
                Yes, Undo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Settings dialog */}
      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="mb-6 text-2xl font-bold">Game Settings</h3>
            <div className="space-y-4">
              <div>
                <p className="mb-3 font-bold">Adjust Score</p>
                <div className="space-y-2">
                  <ScoreAdjuster
                    label={teamName}
                    value={state.score.team}
                    onChange={(amt) => game.adjustScore("team", amt)}
                  />
                  <ScoreAdjuster
                    label={opponentName}
                    value={state.score.opponent}
                    onChange={(amt) => game.adjustScore("opponent", amt)}
                  />
                </div>
              </div>
              {teamOverlayToken && (
                <OverlayLinkCard
                  compact
                  teamId={teamId}
                  teamToken={teamOverlayToken}
                  gameToken={overlayToken}
                  canReset={canResetOverlay}
                />
              )}
              {canDelete && (
                <button
                  type="button"
                  onClick={() => {
                    setShowSettings(false);
                    setShowDeleteConfirm(true);
                  }}
                  className="w-full rounded-xl bg-red-100 py-3 font-bold text-red-700"
                >
                  Delete this game
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="w-full rounded-xl bg-gray-600 py-3 font-bold text-white"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {canDelete && showDeleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="mb-4 text-2xl font-bold text-red-600">
              Delete this game?
            </h3>
            <p className="mb-6 text-lg">
              All plays, stats, and scores for this game will be permanently
              removed.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="rounded-xl bg-gray-600 py-4 font-bold text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteGame}
                className="rounded-xl bg-red-600 py-4 font-bold text-white"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom nav (always present during active gameplay) */}
      {!state.completed && (
        <div
          ref={bottomBar}
          className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-5 gap-2 border-t-2 bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          <button
            type="button"
            onClick={() => setShowUndoConfirm(true)}
            disabled={state.plays.length === 0}
            className="rounded-xl bg-orange-600 px-1 py-3 text-sm leading-tight sm:text-base font-bold text-white disabled:opacity-50"
          >
            Undo
          </button>
          <button
            type="button"
            onClick={() => setShowPlays(true)}
            className="rounded-xl bg-blue-600 px-1 py-3 text-sm leading-tight sm:text-base font-bold text-white"
          >
            Plays
          </button>
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="rounded-xl bg-gray-600 px-1 py-3 text-sm leading-tight sm:text-base font-bold text-white"
          >
            Settings
          </button>
          <button
            type="button"
            onClick={() => setShowStatsPanel(true)}
            className="rounded-xl bg-purple-600 px-1 py-3 text-sm leading-tight sm:text-base text-center font-bold text-white"
          >
            Stats
          </button>
          <button
            type="button"
            onClick={handleEndGame}
            className="rounded-xl bg-red-600 px-1 py-3 text-sm leading-tight sm:text-base font-bold text-white"
          >
            {state.half === 1 ? "End Half" : "End Game"}
          </button>
        </div>
      )}

      {/* Play-by-play: view and edit; edits rebuild the score and stats. */}
      {showPlays && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-gray-50">
          <div className="mx-auto max-w-2xl p-4 pb-24">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-2xl font-bold">Play-by-play</h2>
              <button
                type="button"
                onClick={() => setShowPlays(false)}
                className="rounded-xl bg-gray-700 px-4 py-2 font-bold text-white"
              >
                Done
              </button>
            </div>
            <PlayByPlay
              state={state}
              teamName={teamName}
              opponentName={opponentName}
              canEdit
              onChange={async (entries) => {
                // Keep snaps a coach set on film (maybe on another device) since this page loaded.
                const { data } = await supabase.from("rr_games").select("game_data").eq("id", gameId).single();
                const saved = (data?.game_data as GameState | null)?.plays ?? [];
                game.replaceEntries(keepFilmTimes(entries, saved));
              }}
            />
          </div>
        </div>
      )}

      {/* Slide-over in-game stats panel */}
      <InGameStatsPanel
        open={showStatsPanel}
        onClose={() => setShowStatsPanel(false)}
        state={state}
        teamName={teamName}
        opponentName={opponentName}
      />
    </main>
  );
}

function ScoreAdjuster({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (delta: number) => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-xl bg-gray-50 p-3">
      <span className="font-semibold">{label}</span>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onChange(-1)}
          className="h-10 w-10 rounded-lg bg-red-500 font-bold text-white"
        >
          -
        </button>
        <span className="w-12 text-center text-xl font-bold">{value}</span>
        <button
          type="button"
          onClick={() => onChange(1)}
          className="h-10 w-10 rounded-lg bg-green-500 font-bold text-white"
        >
          +
        </button>
      </div>
    </div>
  );
}
