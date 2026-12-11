"use client";

import { useState } from "react";
import type { PenaltyData, PenaltyResult, PenaltyTiming, Play, PlayPenalty } from "@/lib/types";
import {
  ENFORCEMENT_LABELS,
  OTHER_PENALTY,
  defaultEnforcement,
  enforcedYards,
  findPenalty,
  penaltiesFor,
  type EnforcementChoice,
  type PenaltySide,
} from "@/lib/penalties";
import { walkOffPenalty } from "@/lib/game-engine";
import YardStepper from "./YardStepper";

/** The snap a foul may have happened during. */
export interface PenaltyPlay {
  entry: Play;
  /** "#36 Run · +6 yds" */
  label: string;
}

type When = PenaltyTiming | "on_play";

interface PenaltyEntryProps {
  /** Ball spot (yards from the offense's goal line), for a dead-ball foul. */
  lineOfScrimmage: number;
  /** Start from an existing dead-ball penalty (play-by-play edits). */
  initial?: Partial<PenaltyData>;
  /** The last snap: offers "During the play". */
  play?: PenaltyPlay | null;
  /** Start from (or only offer) a foul during `play`. */
  initialPlay?: PlayPenalty;
  onlyOnPlay?: boolean;
  submitLabel?: string;
  onSubmit: (data: PenaltyData) => void;
  onSubmitPlay?: (penalty: PlayPenalty) => void;
}

type DownEffect = "replay" | "lossOfDown" | "firstDown";

/** What the scorer logged for a play, before any penalty changed it. */
function loggedPlay(e: Play) {
  return { playType: e.playType, complete: e.complete, lineOfScrimmage: e.lineOfScrimmage, yards: e.playPenalty?.logged?.yards ?? e.yards ?? 0 };
}

const choice = (on: boolean, color: string) => `rounded-xl py-3 font-bold ${on ? `${color} text-white` : "bg-gray-100"}`;

export default function PenaltyEntry({
  lineOfScrimmage,
  initial,
  play,
  initialPlay,
  onlyOnPlay = false,
  submitLabel = "Record Penalty",
  onSubmit,
  onSubmitPlay,
}: PenaltyEntryProps) {
  const fromPlay = initialPlay ?? null;
  const start = fromPlay ?? initial;
  const logged = play ? loggedPlay(play.entry) : null;
  const playEnd = logged ? Math.max(0, Math.min(49, logged.lineOfScrimmage + logged.yards)) : 0;

  const [when, setWhen] = useState<When>(
    onlyOnPlay || fromPlay ? "on_play" : (initial?.timing ?? (play && onSubmitPlay ? "on_play" : "before_snap")),
  );
  const [result, setResult] = useState<PenaltyResult>(fromPlay?.result ?? "accepted");
  const [enforcement, setEnforcement] = useState<EnforcementChoice>(fromPlay?.enforcement ?? "previous_spot");
  const [spot, setSpot] = useState(fromPlay?.spot ?? playEnd);
  const [side, setSide] = useState<PenaltySide>(start?.onOffense === false ? "defense" : "offense");
  const [code, setCode] = useState(start?.penaltyCode ?? "");
  const [otherName, setOtherName] = useState(start?.penaltyName ?? "");
  const [yards, setYards] = useState(start?.yards ?? 5);
  const [effect, setEffect] = useState<DownEffect>(
    start?.automaticFirstDown ? "firstDown" : start?.lossOfDown ? "lossOfDown" : "replay",
  );

  const onPlay = when === "on_play" && Boolean(logged);
  const accepted = !onPlay || result === "accepted";
  // Where the yards are walked off from.
  const from = !onPlay
    ? lineOfScrimmage
    : enforcement === "spot"
      ? spot
      : enforcement === "end_of_run"
        ? playEnd
        : logged!.lineOfScrimmage;

  function pick(nextCode: string) {
    setCode(nextCode);
    const def = findPenalty(nextCode);
    if (!def) return;
    setEffect(def.automaticFirstDown ? "firstDown" : def.lossOfDown ? "lossOfDown" : "replay");
    if (onPlay && logged) {
      setYards(def.yards);
      const how = defaultEnforcement(nextCode, def.side === "offense", logged);
      setEnforcement(how);
      if (how === "spot" && !fromPlay?.spot) setSpot(playEnd);
    } else {
      setYards(enforcedYards(def.yards, def.side, lineOfScrimmage).yards);
    }
  }

  function changeSide(next: PenaltySide) {
    if (next === side) return;
    // Penalty names differ by side; clear the pick.
    setSide(next);
    setCode("");
    setEffect("replay");
    if (onPlay && logged) setEnforcement(defaultEnforcement(null, next === "offense", logged));
  }

  const def = findPenalty(code);
  const walked = enforcedYards(onPlay ? yards : def?.yards ?? yards, side, from);
  const note = onPlay
    ? `${yards} yards from the ${from}${walked.halfDistance ? ` (half the distance: ${walked.yards})` : ""} → ball on the ${walkOffPenalty(from, side === "offense", yards)}.`
    : def
      ? walked.halfDistance && def.yards > yards
        ? `${def.yards} yards, half the distance to the goal: ${yards}.`
        : `${def.yards} yards${def.lossOfDown ? ", loss of down" : ""}${def.automaticFirstDown ? ", automatic first down" : ""}.`
      : null;

  function submit() {
    const foul = {
      onOffense: side === "offense",
      lossOfDown: side === "offense" && effect === "lossOfDown",
      automaticFirstDown: side === "defense" && effect === "firstDown",
      ...(code ? { penaltyCode: code } : {}),
      ...(code === OTHER_PENALTY && otherName.trim() ? { penaltyName: otherName.trim() } : {}),
    };
    if (onPlay && onSubmitPlay) {
      onSubmitPlay({
        result,
        enforcement,
        yards,
        ...foul,
        ...(result === "accepted" && enforcement === "spot" ? { spot } : {}),
      });
      return;
    }
    onSubmit({ yards, ...foul, timing: when === "after_play" ? "after_play" : "before_snap" });
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white p-6 shadow-xl">
        <p className="mb-3 text-sm font-bold text-gray-600">PENALTY</p>

        {!onlyOnPlay && (
          <div className="mb-4">
            <p className="mb-2 text-sm font-bold text-gray-700">When was the foul?</p>
            <div className="grid gap-2">
              {play && onSubmitPlay && (
                <button type="button" onClick={() => setWhen("on_play")} className={choice(when === "on_play", "bg-gray-800")}>
                  During {play.label}
                </button>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setWhen("before_snap")} className={choice(when === "before_snap", "bg-gray-800")}>
                  Before the snap
                </button>
                <button type="button" onClick={() => setWhen("after_play")} className={choice(when === "after_play", "bg-gray-800")}>
                  End of or After the play
                </button>
              </div>
            </div>
            <p className="mt-2 text-xs text-gray-500">
              {onPlay
                ? "Saved with that play: no new play number."
                : when === "after_play"
                  ? "A dead-ball foul after the whistle: the play stands, and the yards go from where it ended."
                  : "False start, offside, delay of game…: no play, yards from the ball."}
            </p>
          </div>
        )}

        {onPlay && (
          <div className="mb-4">
            <p className="mb-2 text-sm font-bold text-gray-700">Penalty was:</p>
            <div className="grid grid-cols-3 gap-2">
              <button type="button" onClick={() => setResult("accepted")} className={choice(result === "accepted", "bg-red-600")}>
                Accepted
              </button>
              <button type="button" onClick={() => setResult("declined")} className={choice(result === "declined", "bg-gray-600")}>
                Declined
              </button>
              <button type="button" onClick={() => setResult("offsetting")} className={choice(result === "offsetting", "bg-yellow-600")}>
                Offsetting
              </button>
            </div>
            <p className="mt-2 text-xs text-gray-500">
              {result === "declined"
                ? "The play stands as logged."
                : result === "offsetting"
                  ? "Fouls on both teams: no play, replay the down."
                  : null}
            </p>
          </div>
        )}

        <div className="mb-4">
          <p className="mb-2 text-sm font-bold text-gray-700">Penalty on:</p>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => changeSide("offense")} className={choice(side === "offense", "bg-red-600")}>
              Offense
            </button>
            <button type="button" onClick={() => changeSide("defense")} className={choice(side === "defense", "bg-blue-600")}>
              Defense
            </button>
          </div>
        </div>

        <div className="mb-4">
          <label className="mb-2 block text-sm font-bold text-gray-700">Penalty (optional)</label>
          <select
            value={code}
            onChange={(e) => pick(e.target.value)}
            className="w-full rounded-xl border-2 border-gray-300 bg-white px-4 py-3 font-semibold focus:border-red-500 focus:outline-none"
          >
            <option value="">Not specified</option>
            {penaltiesFor(side).map((p) => (
              <option key={p.code} value={p.code}>
                {p.name} ({p.yards})
              </option>
            ))}
            <option value={OTHER_PENALTY}>Other…</option>
          </select>
          {code === OTHER_PENALTY && (
            <input
              type="text"
              value={otherName}
              onChange={(e) => setOtherName(e.target.value)}
              placeholder="What was called"
              maxLength={60}
              className="mt-2 w-full rounded-xl border-2 border-gray-300 px-4 py-3 font-semibold focus:border-red-500 focus:outline-none"
            />
          )}
        </div>

        {onPlay && accepted && (
          <div className="mb-4">
            <p className="mb-2 text-sm font-bold text-gray-700">Walked off from:</p>
            <div className="grid gap-2">
              {(["previous_spot", "spot", "end_of_run"] as const).map((how) => (
                <button key={how} type="button" onClick={() => setEnforcement(how)} className={choice(enforcement === how, "bg-gray-800")}>
                  {ENFORCEMENT_LABELS[how]}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-gray-500">
              {enforcement === "previous_spot"
                ? `The play doesn't count: no yards or stats. From the ${logged!.lineOfScrimmage}.`
                : enforcement === "spot"
                  ? "The play counts up to the foul; nothing after it (a score or turnover) counts."
                  : `The whole play counts, then the penalty from where it ended (the ${playEnd}).`}
            </p>
            {enforcement === "spot" && (
              <div className="mt-3">
                <p className="mb-1 text-sm font-bold text-gray-700">Where was the foul?</p>
                <YardStepper value={spot} onChange={setSpot} max={49} label="Spot of the foul" buttonClass="bg-gray-200" />
              </div>
            )}
          </div>
        )}

        {accepted && (
          <>
            <div className="mb-4">
              <p className="mb-2 text-sm font-bold text-gray-700">Penalty yards:</p>
              <div className="mb-3 flex gap-3">
                <button type="button" onClick={() => setYards(Math.max(0, yards - 1))} className="rounded-lg bg-gray-300 px-4 py-2 font-bold">
                  -1
                </button>
                <input
                  type="number"
                  value={yards}
                  onChange={(e) => setYards(Math.max(0, parseInt(e.target.value) || 0))}
                  className="min-w-0 flex-1 rounded-xl border-2 px-4 py-3 text-center text-2xl font-bold"
                />
                <button type="button" onClick={() => setYards(yards + 1)} className="rounded-lg bg-gray-300 px-4 py-2 font-bold">
                  +1
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[5, 10, 15].map((y) => (
                  <button
                    key={y}
                    type="button"
                    onClick={() => setYards(onPlay ? y : enforcedYards(y, side, lineOfScrimmage).yards)}
                    className="rounded-lg bg-gray-100 py-2 font-semibold"
                  >
                    {y}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-gray-500">{note ?? `From the ball on the ${lineOfScrimmage}.`}</p>
            </div>

            <div>
              <p className="mb-2 text-sm font-bold text-gray-700">Down:</p>
              <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={() => setEffect("replay")} className={choice(effect === "replay", "bg-yellow-600")}>
                  Replay Down
                </button>
                {side === "offense" ? (
                  <button type="button" onClick={() => setEffect("lossOfDown")} className={choice(effect === "lossOfDown", "bg-orange-600")}>
                    Loss of Down
                  </button>
                ) : (
                  <button type="button" onClick={() => setEffect("firstDown")} className={choice(effect === "firstDown", "bg-green-600")}>
                    Automatic 1st Down
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      <button type="button" onClick={submit} className="w-full rounded-2xl bg-red-600 py-5 text-xl font-bold text-white shadow-2xl">
        {submitLabel}
      </button>
    </div>
  );
}
