"use client";

import { useState } from "react";
import { FIELD_MAX, FIELD_MIN, FIRST_DOWN_LINES, getFirstDownTargetLine, type SpotData } from "@/lib/game-engine";
import { ordinal } from "@/lib/scorebug";
import type { Possession } from "@/lib/types";
import YardInput from "./YardInput";

/** Yard lines worth one tap: own 5, 10, the 17/33 lines, midfield, 40, 45. */
const QUICK_SPOTS = [5, 10, 17, 25, 33, 40, 45];

/**
 * Set the ball, down and spot by hand: the scorer fixing the field state
 * mid-game (a missed play, a spot that came out wrong). Used on the scoring
 * screen and when editing a spot change in the play-by-play.
 */
export default function SpotEditor({
  initial,
  teamName,
  opponentName,
  onSave,
  onCancel,
  saveLabel = "Set spot",
}: {
  initial: SpotData;
  teamName: string;
  opponentName: string;
  onSave: (spot: Required<SpotData>) => void;
  onCancel?: () => void;
  saveLabel?: string;
}) {
  const [possession, setPossession] = useState<Possession>(initial.possession);
  const [down, setDown] = useState(Math.max(1, Math.min(4, initial.down || 1)));
  const [los, setLos] = useState(Math.max(FIELD_MIN, Math.min(FIELD_MAX - 1, initial.lineOfScrimmage)));
  const [chosenTarget, setChosenTarget] = useState<number | undefined>(initial.firstDownTarget);

  // A line to gain behind the ball isn't one: fall back to the next line past it.
  const target = getFirstDownTargetLine(los, chosenTarget);
  const togo = target - los;
  const offense = possession === "team" ? teamName : opponentName;

  const nudge = (d: number) => setLos((v) => Math.max(FIELD_MIN, Math.min(FIELD_MAX - 1, v + d)));

  return (
    <div className="space-y-4">
      <div>
        <p className="mb-2 font-bold text-gray-700">Ball</p>
        <div className="grid grid-cols-2 gap-2">
          {(["team", "opponent"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPossession(p)}
              className={`rounded-xl py-3 font-bold ${
                possession === p ? (p === "team" ? "bg-green-600 text-white" : "bg-blue-600 text-white") : "bg-gray-100"
              }`}
            >
              {p === "team" ? teamName : opponentName}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-2 font-bold text-gray-700">Down</p>
        <div className="grid grid-cols-4 gap-2">
          {[1, 2, 3, 4].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDown(d)}
              className={`rounded-xl py-3 font-bold ${down === d ? "bg-gray-800 text-white" : "bg-gray-100"}`}
            >
              {ordinal(d)}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="font-bold text-gray-700">Ball on</p>
        <p className="mb-2 text-xs text-gray-500">
          Yards from {offense}&apos;s own goal line. They score at {FIELD_MAX}.
        </p>
        <div className="grid grid-cols-5 items-center gap-2">
          <button type="button" onClick={() => nudge(-5)} className="rounded-xl bg-gray-100 py-3 font-bold">
            −5
          </button>
          <button type="button" onClick={() => nudge(-1)} className="rounded-xl bg-gray-100 py-3 font-bold">
            −1
          </button>
          <YardInput
            value={los}
            onChange={setLos}
            min={FIELD_MIN}
            max={FIELD_MAX - 1}
            label="Ball on"
            className="w-full rounded-xl border-2 py-2 text-center text-2xl font-bold"
          />
          <button type="button" onClick={() => nudge(1)} className="rounded-xl bg-gray-100 py-3 font-bold">
            +1
          </button>
          <button type="button" onClick={() => nudge(5)} className="rounded-xl bg-gray-100 py-3 font-bold">
            +5
          </button>
        </div>
        {/* One tap to the usual spots: own 5 (start of a drive), the line-to-gain lines, midfield. */}
        <div className="mt-2 grid grid-cols-7 gap-1">
          {QUICK_SPOTS.map((y) => (
            <button
              key={y}
              type="button"
              onClick={() => setLos(y)}
              aria-label={`Ball on ${y}`}
              className={`rounded-lg py-2 text-sm font-bold ${los === y ? "bg-gray-800 text-white" : "bg-gray-100 text-gray-700"}`}
            >
              {y}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-2 font-bold text-gray-700">1st down at</p>
        <div className="grid grid-cols-3 gap-2">
          {FIRST_DOWN_LINES.map((line) => (
            <button
              key={line}
              type="button"
              disabled={line <= los}
              onClick={() => setChosenTarget(line)}
              className={`rounded-xl py-3 font-bold disabled:opacity-30 ${
                target === line ? "bg-gray-800 text-white" : "bg-gray-100"
              }`}
            >
              {line >= FIELD_MAX ? "Goal" : line}
            </button>
          ))}
        </div>
      </div>

      <p className="rounded-xl bg-amber-50 p-3 text-center text-lg font-bold text-amber-900">
        {offense} ball · {ordinal(down)} & {target >= FIELD_MAX ? `Goal (${togo})` : togo} · Ball on {los}
      </p>

      <div className={onCancel ? "grid grid-cols-2 gap-3" : ""}>
        {onCancel && (
          <button type="button" onClick={onCancel} className="rounded-xl bg-gray-600 py-4 font-bold text-white">
            Cancel
          </button>
        )}
        <button
          type="button"
          onClick={() => onSave({ possession, down, lineOfScrimmage: los, firstDownTarget: target })}
          className="w-full rounded-xl bg-amber-600 py-4 font-bold text-white"
        >
          {saveLabel}
        </button>
      </div>
    </div>
  );
}
