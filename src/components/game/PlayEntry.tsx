"use client";

import { playerLabel, comparePlayers } from "@/lib/types";
import YardStepper from "./YardStepper";
import { useEffect, useState } from "react";
import { readDraft, writeDraft } from "@/lib/draft";
import { reachToConfirm, shortYards, type Reach } from "@/lib/line-to-gain";
import type {
  FumbleResult,
  GameState,
  Play,
  PlayData,
  Possession,
  RosterEntry,
  SackType,
} from "@/lib/types";

/** A play plus interception return details (only sent when editing a logged play). */
export type PlayEntryResult = PlayData & {
  interceptionReturnTD?: boolean;
  returnSpot?: number;
};

interface PlayEntryProps {
  /** The situation before the snap. */
  state: Pick<GameState, "possession" | "yardsToGo" | "lineOfScrimmage">;
  roster: RosterEntry[];
  onSubmit: (play: PlayEntryResult) => void;
  /** Editing a logged play: start from it and ask for interception return details inline. */
  initial?: Play;
  submitLabel?: string;
  /**
   * Live scoring: keep the half-entered play on the device under this key,
   * for the situation `stamp` names, and bring it back after a reload.
   */
  draft?: { key: string; stamp: string };
}

/** What a half-entered play keeps (see the draft prop). */
type PlayDraft = {
  playType: PlayType;
  yards: number;
  players: Players;
  split: boolean;
  flags: Flags;
  fumbleReturnSpot: number | null;
  fumbleTD: boolean;
  lastPasser: string;
  lastRusher: string;
};

type PlayType = "pass" | "run" | "punt";

const PLAY_TYPES: { type: PlayType; label: string; active: string }[] = [
  { type: "pass", label: "Pass", active: "bg-blue-500" },
  { type: "run", label: "Run", active: "bg-green-500" },
  { type: "punt", label: "Punt", active: "bg-orange-500" },
];

type Players = {
  passer: string;
  receiver: string;
  rusher: string;
  defender: string;
  /** Shares the flag pull with defender (half credit each). */
  defender2: string;
};

type Flags = {
  complete: boolean;
  firstDown: boolean;
  touchdown: boolean;
  interception: boolean;
  flagPull: boolean;
  safety: boolean;
  passDeflection: boolean;
  sack: SackType | null;
  fumble: FumbleResult | null;
};

const offenseFlagDefaults: Flags = {
  complete: true,
  firstDown: false,
  touchdown: false,
  interception: false,
  flagPull: false,
  safety: false,
  passDeflection: false,
  sack: null,
  fumble: null,
};

const defenseFlagDefaults: Flags = {
  ...offenseFlagDefaults,
  flagPull: true, // Defense default = flag pull (common case).
};

function initialPlayType(p?: Play): PlayType {
  if (!p) return "pass";
  return p.playType === "run" || p.playType === "punt" ? p.playType : "pass";
}

function initialFlags(p: Play | undefined, isOffense: boolean): Flags {
  if (!p) return isOffense ? offenseFlagDefaults : defenseFlagDefaults;
  const coverage = p.playType === "coverage_sack" || (p.sack && p.sackType === "coverage");
  return {
    complete: p.complete ?? true,
    // The form adds a first down on its own when the yards reach the line, so
    // only carry over a first down that the yards don't explain.
    firstDown: Boolean(p.firstDown) && !((p.yards ?? 0) >= p.yardsToGo && p.yardsToGo > 0),
    touchdown: Boolean(p.touchdown),
    interception: Boolean(p.interception),
    flagPull: Boolean(p.flagPull),
    safety: Boolean(p.safety),
    passDeflection: Boolean(p.passDeflection),
    sack: coverage ? "coverage" : p.sack ? "player" : null,
    fumble: p.fumble ?? null,
  };
}

/** Play entry form, for live scoring and for editing a logged play. */
export default function PlayEntry({ state, roster, onSubmit, initial, submitLabel, draft }: PlayEntryProps) {
  const isOffense = state.possession === "team";
  const editing = Boolean(initial);
  // A play that was half-entered when the page went away. (The caller only
  // passes draft once the page has hydrated, since the server can't see it.)
  const [saved] = useState(() => (!editing && draft ? readDraft<PlayDraft>(draft.key, draft.stamp) : null));
  const [playType, setPlayType] = useState<PlayType>(saved?.playType ?? initialPlayType(initial));
  // A touchdown whose yards the engine worked out edits as 0 (keep it worked out).
  const [yards, setYards] = useState(saved?.yards ?? (initial?.yardsAuto ? 0 : (initial?.yards ?? 0)));
  const [players, setPlayers] = useState<Players>(saved?.players ?? {
    passer: initial?.passer ?? "",
    receiver: initial?.receiver ?? "",
    rusher: initial?.rusher ?? "",
    defender: initial?.defender ?? "",
    defender2: initial?.defender2 ?? "",
  });
  const [split, setSplit] = useState(saved?.split ?? Boolean(initial?.defender2));
  const [flags, setFlags] = useState<Flags>(saved?.flags ?? initialFlags(initial, isOffense));
  const [returnTD, setReturnTD] = useState(Boolean(initial?.interceptionReturnTD));
  const [returnSpot, setReturnSpot] = useState(initial?.returnSpot ?? 20);
  // Lost fumble returned: where the recovering team takes over, from its own
  // goal line. Null = where the ball came out.
  const [fumbleReturnSpot, setFumbleReturnSpot] = useState<number | null>(saved ? saved.fumbleReturnSpot :
    initial?.fumble === "lost" && initial.returnSpot != null ? initial.returnSpot : null,
  );
  const [fumbleTD, setFumbleTD] = useState(saved?.fumbleTD ?? Boolean(initial?.fumble === "lost" && initial.fumbleReturnTD));
  /** A gain that reaches the line or the goal exactly, waiting for the scorer to confirm. */
  const [confirmReach, setConfirmReach] = useState<Reach | null>(null);
  const [lastPasser, setLastPasser] = useState(saved?.lastPasser ?? "");
  const [lastRusher, setLastRusher] = useState(saved?.lastRusher ?? "");

  // Live scoring: keep saving the half-entered play as it changes.
  const draftKey = editing ? undefined : draft?.key;
  const draftStamp = draft?.stamp ?? "";
  useEffect(() => {
    if (!draftKey) return;
    const d: PlayDraft = { playType, yards, players, split, flags, fumbleReturnSpot, fumbleTD, lastPasser, lastRusher };
    writeDraft(draftKey, draftStamp, d);
  }, [draftKey, draftStamp, playType, yards, players, split, flags, fumbleReturnSpot, fumbleTD, lastPasser, lastRusher]);

  // Live scoring: when possession flips, reset to that side's defaults.
  const [seenPossession, setSeenPossession] = useState<Possession>(state.possession);
  if (!editing && seenPossession !== state.possession) {
    setSeenPossession(state.possession);
    setFlags(isOffense ? offenseFlagDefaults : defenseFlagDefaults);
    setPlayers({
      passer: isOffense ? lastPasser : "",
      receiver: "",
      rusher: isOffense ? lastRusher : "",
      defender: "",
      defender2: "",
    });
    setSplit(false);
    setYards(0);
  }

  const isPunt = playType === "punt";
  const isCoverageSack = playType === "pass" && flags.sack === "coverage";
  const isSack = playType === "pass" && flags.sack !== null;
  // Nothing to pull on an incomplete pass (or an interception).
  const incompletePass = playType === "pass" && !isSack && (!flags.complete || flags.interception);
  // Two defenders can share a flag pull, including a sack.
  const canSplit = !isOffense && !isPunt && !isCoverageSack && flags.flagPull;
  // Fumbles happen on runs and after a catch.
  const canFumble = playType === "run" || (playType === "pass" && flags.complete && !isSack);

  const sortedRoster = [...roster].sort(
    comparePlayers,
  );

  function update(patch: Partial<Flags>) {
    setFlags((f) => {
      const next = { ...f, ...patch };
      // Keep outcomes that can't go together apart.
      if (patch.sack) {
        next.complete = false;
        next.touchdown = false;
        next.interception = false;
        next.passDeflection = false;
        next.fumble = null;
        if (!isOffense) next.flagPull = patch.sack === "player";
      }
      if (patch.touchdown || patch.interception || patch.passDeflection) next.sack = null;
      if (patch.interception) {
        // A picked-off pass isn't a completion.
        next.complete = false;
        next.passDeflection = false;
        next.fumble = null;
        if (!isOffense) next.flagPull = false;
      }
      // A safety ends the play in the offense's end zone: no score for them, no pick.
      if (patch.safety) {
        next.touchdown = false;
        next.interception = false;
        if (next.fumble === "lost") next.fumble = null;
      }
      if (patch.touchdown || patch.interception) next.safety = false;
      // A fumble ends the play where the ball hits the ground, not with a flag pull.
      if (patch.fumble && !isOffense) next.flagPull = false;
      if (patch.fumble === "lost") {
        next.touchdown = false;
        next.safety = false;
      }
      if (patch.touchdown) {
        if (next.fumble === "lost") next.fumble = null;
        if (!isOffense) next.flagPull = false;
      }
      // A deflected pass falls incomplete.
      if (patch.passDeflection) {
        next.complete = false;
        next.fumble = null;
        next.touchdown = false;
        if (!isOffense) next.flagPull = false;
      }
      if (patch.complete === true) {
        next.passDeflection = false;
        next.interception = false;
      }
      if (patch.complete === false) {
        next.fumble = null;
        // The ball's dead when it lands: no flag to pull.
        if (!isOffense && !next.sack) next.flagPull = false;
      }
      // Back to a completion: the defense's usual flag pull.
      if (patch.complete === true && !isOffense && !next.sack && !next.interception && !next.touchdown) {
        next.flagPull = true;
      }
      if (patch.flagPull === false && next.sack === "player") next.sack = null;
      return next;
    });
  }

  function choosePlayType(t: PlayType) {
    setPlayType(t);
    setFlags((f) => ({
      ...f,
      sack: t === "pass" ? f.sack : null,
      interception: t === "pass" ? f.interception : false,
      passDeflection: t === "pass" ? f.passDeflection : false,
      fumble: t === "punt" ? null : f.fumble,
    }));
  }

  function quickYards(delta: number) {
    setYards((y) => Math.max(-20, Math.min(60, y + delta)));
  }

  /**
   * A gain that reaches the goal line, or exactly reaches the line to gain,
   * without Touchdown / 1st Down picked could be just short, so ask instead
   * of assuming. "Short" spots the ball a yard back.
   */
  function reachNeedingConfirm(): Reach | null {
    return reachToConfirm({
      yards,
      yardsToGo: state.yardsToGo,
      lineOfScrimmage: state.lineOfScrimmage,
      noSpot:
        isPunt || isSack || flags.interception || flags.safety || flags.fumble === "lost" ||
        (playType === "pass" && !flags.complete),
      touchdownPicked: flags.touchdown,
      // Editing a play already logged as a first down: that was confirmed then.
      firstDownPicked: flags.firstDown || Boolean(initial?.firstDown),
    });
  }

  // The question only stands while the play still qualifies (yards unchanged etc.).
  const pendingReach = confirmReach && reachNeedingConfirm() === confirmReach ? confirmReach : null;

  function handleSubmit(choice?: "reached" | "short") {
    if (!choice) {
      const reach = reachNeedingConfirm();
      if (reach) {
        setConfirmReach(reach);
        return;
      }
    }
    setConfirmReach(null);
    if (isPunt) {
      onSubmit({ possession: state.possession, playType: "punt", isPunt: true, yards: 0 });
      // The other team's first snap is almost always a pass, not another punt.
      if (!editing) choosePlayType("pass");
      return;
    }

    const playYards = isCoverageSack
      ? 0
      : choice === "short" && pendingReach
        ? shortYards(pendingReach, yards, state.lineOfScrimmage)
        : yards;
    const confirmedTD = choice === "reached" && pendingReach === "touchdown";
    const confirmedFirstDown = choice === "reached" && pendingReach === "firstDown";
    const fumble = canFumble ? flags.fumble : null;
    const complete = playType === "pass" ? flags.complete && !isSack : true;

    const playData: PlayEntryResult = {
      possession: state.possession,
      playType,
      yards: playYards,
      complete,
      // Only a first down the scorer picked (or confirmed). One the yardage
      // reaches is worked out by the engine, so it's recalculated after edits.
      firstDown: !isCoverageSack && fumble !== "lost" && (flags.firstDown || confirmedFirstDown),
      touchdown: (flags.touchdown || confirmedTD) && fumble !== "lost" && !isSack,
      interception: playType === "pass" && flags.interception,
      flagPull: !isOffense && !isCoverageSack && !incompletePass && flags.flagPull,
      safety: flags.safety,
      passDeflection: !isOffense && playType === "pass" && flags.passDeflection,
      ...(isSack ? { sack: true, sackType: flags.sack ?? "player" } : {}),
      ...(fumble ? { fumble } : {}),
      ...(fumble === "lost" && fumbleTD ? { fumbleReturnTD: true } : {}),
      ...(fumble === "lost" && !fumbleTD && fumbleReturnSpot != null ? { returnSpot: fumbleReturnSpot } : {}),
      passer: playType === "pass" ? players.passer || null : null,
      receiver: playType === "pass" && complete ? players.receiver || null : null,
      rusher: playType === "run" ? players.rusher || null : null,
      defender: !isOffense && !isCoverageSack ? players.defender || null : null,
      defender2:
        canSplit && split && players.defender && players.defender2 && players.defender2 !== players.defender
          ? players.defender2
          : null,
    };
    if (editing && playData.interception) {
      playData.interceptionReturnTD = returnTD;
      if (!returnTD) playData.returnSpot = returnSpot;
    }

    onSubmit(playData);
    if (editing) return;

    // Remember last passer / rusher for offense convenience.
    if (playType === "pass" && players.passer) setLastPasser(players.passer);
    if (playType === "run" && players.rusher) setLastRusher(players.rusher);

    setYards(0);
    setPlayers({
      passer: isOffense ? players.passer : "",
      receiver: "",
      rusher: isOffense ? players.rusher : "",
      defender: "",
      defender2: "",
    });
    setSplit(false);
    setFumbleReturnSpot(null);
    setFumbleTD(false);
    setFlags(isOffense ? offenseFlagDefaults : defenseFlagDefaults);
  }

  const playerSelect = (
    value: string,
    onChange: (v: string) => void,
    placeholder: string,
    focus: string,
    exclude?: string,
  ) => (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full rounded-xl border-2 border-gray-300 px-4 py-3 font-semibold focus:outline-none ${focus}`}
    >
      <option value="">{placeholder}</option>
      {sortedRoster.filter((p) => p.id !== exclude).map((p) => (
        <option key={p.id} value={p.id}>
          {playerLabel(p)}
        </option>
      ))}
    </select>
  );

  const toggle = (key: string, on: boolean, onClass: string, label: string, onClick: () => void) => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      className={`rounded-xl py-3 font-bold ${on ? `${onClass} text-white` : "bg-gray-100"}`}
    >
      {label}
    </button>
  );

  const choice = (on: boolean, label: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg px-2 py-2 text-sm font-bold ${
        on ? "bg-gray-800 text-white" : "bg-white text-gray-700 ring-1 ring-gray-300"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-4">
      {/* Play type */}
      <div className="rounded-2xl bg-white p-6 shadow-xl">
        <p className="mb-3 text-sm font-bold text-gray-600">PLAY TYPE</p>
        <div className="grid grid-cols-3 gap-2">
          {PLAY_TYPES.map((t) => (
            <button
              key={t.type}
              type="button"
              onClick={() => choosePlayType(t.type)}
              className={`rounded-xl px-1 py-4 text-sm font-bold ${
                playType === t.type ? `${t.active} text-white` : "bg-gray-100 text-gray-700"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Players */}
      {!isPunt && (
        <div className="rounded-2xl bg-white p-6 shadow-xl">
          <p className="mb-3 text-sm font-bold text-gray-600">PLAYERS</p>
          {isOffense ? (
            <div className="space-y-3">
              {playType === "pass" && (
                <>
                  {playerSelect(players.passer, (v) => setPlayers({ ...players, passer: v }), "Select Passer", "focus:border-blue-500")}
                  {flags.complete && !isSack &&
                    playerSelect(players.receiver, (v) => setPlayers({ ...players, receiver: v }), "Select Receiver", "focus:border-green-500")}
                </>
              )}
              {playType === "run" &&
                playerSelect(players.rusher, (v) => setPlayers({ ...players, rusher: v }), "Select Rusher", "focus:border-green-500")}
            </div>
          ) : isCoverageSack ? (
            <p className="text-sm text-gray-500">No defender is credited on a coverage sack.</p>
          ) : (
            <div className="space-y-3">
              {playerSelect(
                players.defender,
                (v) => setPlayers({ ...players, defender: v, defender2: v === players.defender2 ? "" : players.defender2 }),
                "Select Defender",
                "focus:border-purple-500",
              )}
              {canSplit &&
                (split ? (
                  <>
                    {playerSelect(
                      players.defender2,
                      (v) => setPlayers({ ...players, defender2: v }),
                      "Select 2nd Defender",
                      "focus:border-purple-500",
                      players.defender,
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-gray-500">
                        Shared {isSack ? "sack" : "flag pull"}: each defender gets half credit.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSplit(false);
                          setPlayers({ ...players, defender2: "" });
                        }}
                        className="shrink-0 text-sm font-semibold text-gray-500 underline"
                      >
                        Remove
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSplit(true)}
                    className="w-full rounded-xl border-2 border-dashed border-gray-300 py-2 text-sm font-semibold text-gray-600"
                  >
                    + Split with a 2nd defender
                  </button>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Yards */}
      {!isPunt && !isCoverageSack && (
        <div className="rounded-2xl bg-white p-6 shadow-xl">
          <p className="mb-3 text-sm font-bold text-gray-600">
            YARDS{flags.fumble && canFumble ? " (to where the ball was fumbled)" : ""}
          </p>
          {flags.touchdown && !isSack && (
            <p className="-mt-2 mb-3 text-xs text-gray-500">
              Touchdown: leave at 0 to use the distance to the end zone ({Math.max(0, 50 - state.lineOfScrimmage)} yds).
            </p>
          )}
          <div className="mb-4 flex items-center gap-2">
            <button type="button" onClick={() => quickYards(-5)} className="flex-shrink-0 rounded-xl bg-red-500 px-4 py-3 font-bold text-white">
              -5
            </button>
            <button type="button" onClick={() => quickYards(-1)} className="flex-shrink-0 rounded-xl bg-red-400 px-4 py-3 font-bold text-white">
              -1
            </button>
            <input
              type="number"
              value={yards}
              onChange={(e) => setYards(parseInt(e.target.value) || 0)}
              className="min-w-0 flex-1 rounded-xl border-2 px-2 py-3 text-center text-2xl font-bold"
            />
            <button type="button" onClick={() => quickYards(1)} className="flex-shrink-0 rounded-xl bg-green-400 px-4 py-3 font-bold text-white">
              +1
            </button>
            <button type="button" onClick={() => quickYards(5)} className="flex-shrink-0 rounded-xl bg-green-500 px-4 py-3 font-bold text-white">
              +5
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[10, 15, 20, 25, 30, 40].map((y) => (
              <button key={y} type="button" onClick={() => setYards(y)} className="rounded-lg bg-gray-100 py-2 font-semibold">
                {y}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Outcome */}
      {!isPunt && (
        <div className="rounded-2xl bg-white p-6 shadow-xl">
          <p className="mb-3 text-sm font-bold text-gray-600">OUTCOME</p>
          <div className="grid grid-cols-2 gap-3">
            {playType === "pass" && !isSack &&
              toggle("complete", flags.complete, "bg-green-500", flags.complete ? "✓ Complete" : "✗ Incomplete", () =>
                update({ complete: !flags.complete }),
              )}
            {playType === "pass" &&
              toggle("sack", isSack, "bg-red-700", isOffense ? "Sacked" : "Sack", () =>
                isSack ? update({ sack: null, complete: true }) : update({ sack: "player" }),
              )}
            {!isOffense && !isCoverageSack && !incompletePass &&
              toggle("flagPull", flags.flagPull, "bg-purple-600", "Flag Pull", () => update({ flagPull: !flags.flagPull }))}
            {!isSack && toggle("firstDown", flags.firstDown, "bg-yellow-500", "1st Down", () => update({ firstDown: !flags.firstDown }))}
            {!isSack && toggle("touchdown", flags.touchdown, "bg-green-600", "Touchdown", () => update({ touchdown: !flags.touchdown }))}
            {playType === "pass" && !isSack &&
              toggle("interception", flags.interception, isOffense ? "bg-red-600" : "bg-blue-600", "Interception", () =>
                update({ interception: !flags.interception }),
              )}
            {canFumble &&
              toggle("fumble", flags.fumble !== null, "bg-amber-600", "Fumble", () =>
                update({ fumble: flags.fumble ? null : "dead" }),
              )}
            {toggle("safety", flags.safety, isOffense ? "bg-red-600" : "bg-purple-600", isOffense ? "Safety (+2 them)" : "Safety (+2 us)", () =>
              update({ safety: !flags.safety }),
            )}
            {!isOffense && playType === "pass" && !isSack &&
              toggle("pd", flags.passDeflection, "bg-orange-600", "Pass Deflection", () =>
                update({ passDeflection: !flags.passDeflection }),
              )}
          </div>

          {isSack && (
            <div className="mt-4 rounded-xl bg-red-50 p-3">
              <p className="mb-2 text-sm font-bold text-red-800">What kind of sack?</p>
              <div className="grid grid-cols-2 gap-2">
                {choice(flags.sack === "player", "Flag pulled", () => update({ sack: "player" }))}
                {choice(flags.sack === "coverage", "Coverage sack (7 sec)", () => update({ sack: "coverage" }))}
              </div>
              <p className="mt-2 text-xs text-red-800">
                {flags.sack === "coverage"
                  ? "No throw within the 7-second count. Ball back to the previous spot; the down counts."
                  : "Passer's flag pulled before the throw. Enter the yards lost."}
              </p>
            </div>
          )}

          {canFumble && flags.fumble && (
            <div className="mt-4 rounded-xl bg-amber-50 p-3">
              <p className="mb-2 text-sm font-bold text-amber-900">After the fumble</p>
              <div className="grid grid-cols-2 gap-2">
                {choice(flags.fumble === "dead", "Dead at the spot", () => update({ fumble: "dead" }))}
                {choice(flags.fumble === "lost", isOffense ? "Caught by defense" : "We caught it", () =>
                  update({ fumble: "lost" }),
                )}
              </div>
              <p className="mt-2 text-xs text-amber-900">
                {flags.fumble === "lost"
                  ? "Caught before it hit the ground: change of possession."
                  : "The ball is dead where it was fumbled."}
              </p>
              {flags.fumble === "lost" && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {choice(!fumbleTD, "No touchdown", () => setFumbleTD(false))}
                  {choice(fumbleTD, "Returned for TD", () => setFumbleTD(true))}
                </div>
              )}
              {flags.fumble === "lost" && fumbleTD && (
                <p className="mt-2 text-xs font-semibold text-amber-900">
                  Six points for {isOffense ? "them" : "us"}; {isOffense ? "they try" : "we try"} the point after next.
                </p>
              )}
              {flags.fumble === "lost" &&
                !fumbleTD &&
                (() => {
                  // Where the ball came out, measured from the recovering team's goal line.
                  const cameOut = Math.max(0, Math.min(49, 50 - Math.max(0, Math.min(50, state.lineOfScrimmage + yards))));
                  const spot = fumbleReturnSpot ?? cameOut;
                  const set = (v: number) => setFumbleReturnSpot(Math.max(0, Math.min(49, v)));
                  return (
                    <div className="mt-3">
                      <p className="mb-1 text-sm font-bold text-amber-900">
                        {isOffense ? "They take over at their own" : "We take over at our own"}
                      </p>
                      <YardStepper value={spot} onChange={set} max={49} label="Takes over at" />
                      <p className="mt-1 text-xs text-amber-900">
                        {spot === cameOut
                          ? `Where it came out (${isOffense ? "their" : "our"} ${cameOut}). Add a return with + .`
                          : `Returned ${Math.abs(spot - cameOut)} yds ${spot > cameOut ? "" : "back "}from where it came out (${cameOut}).`}
                        {fumbleReturnSpot != null && (
                          <button type="button" onClick={() => setFumbleReturnSpot(null)} className="ml-2 underline">
                            No return
                          </button>
                        )}
                      </p>
                    </div>
                  );
                })()}
            </div>
          )}

          {editing && playType === "pass" && flags.interception && (
            <div className="mt-4 rounded-xl bg-blue-50 p-3">
              <p className="mb-2 text-sm font-bold text-blue-900">Interception return</p>
              <div className="grid grid-cols-2 gap-2">
                {choice(returnTD, "Returned for TD", () => setReturnTD(true))}
                {choice(!returnTD, "No touchdown", () => setReturnTD(false))}
              </div>
              {!returnTD && (
                <div className="mt-2">
                  <p className="mb-1 text-sm text-blue-900">Takes over at their own</p>
                  <YardStepper value={returnSpot} onChange={setReturnSpot} label="Takes over at" />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {pendingReach && (
        <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-5 shadow-xl">
          <p className="text-lg font-bold text-amber-900">
            {pendingReach === "touchdown" ? "Touchdown?" : "First down?"}
          </p>
          <p className="mt-1 text-sm text-amber-900">
            {pendingReach === "touchdown"
              ? `${yards} yards reaches the goal line.`
              : `${yards} yards reaches the line to gain exactly.`}{" "}
            Did the ball get there, or was it just short?
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleSubmit("reached")}
              className="rounded-xl bg-green-600 py-3 font-bold text-white"
            >
              {pendingReach === "touchdown" ? "Touchdown" : "1st Down"}
            </button>
            <button
              type="button"
              onClick={() => handleSubmit("short")}
              className="rounded-xl bg-gray-700 py-3 font-bold text-white"
            >
              Short ({shortYards(pendingReach, yards, state.lineOfScrimmage)} yds)
            </button>
          </div>
          <button
            type="button"
            onClick={() => setConfirmReach(null)}
            className="mt-2 w-full text-sm font-semibold text-amber-900 underline"
          >
            Back to the play
          </button>
        </div>
      )}

      {!pendingReach && (
      <button
        type="button"
        onClick={() => handleSubmit()}
        className="w-full rounded-2xl bg-blue-600 py-5 text-xl font-bold text-white shadow-2xl"
      >
        {submitLabel ?? (isPunt ? "Record Punt" : isCoverageSack ? "Record Coverage Sack" : "Record Play")}
      </button>
      )}
    </div>
  );
}
