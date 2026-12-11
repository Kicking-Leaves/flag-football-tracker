"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { track } from "@/lib/activity";
import ScorebugBar, { SCOREBUG_POSITIONS, type ScorebugPosition } from "@/components/overlay/ScorebugBar";
import { describePlayType, describeResult } from "@/lib/csv";
import type { GameState, Play } from "@/lib/types";
import { isMarker } from "@/lib/game-engine";
import {
  buildClipItems,
  buildPlayItems,
  cameraBaseMs,
  cutRange,
  nudgeForSnap,
  playLabel,
  timesFromFilmSnap,
  onCamera,
  scorebugAt,
  scorebugTimeline,
  suggestHourShift,
  videoSecondsAt,
  wallAtVideo,
  type FilmItem,
  type FilmPlayItem,
} from "@/lib/film/sync";
import { groupAngles, nextPart, partAt, partFor, type AnglePart } from "@/lib/film/angles";
import {
  CLIP_COLUMNS,
  formatBytes,
  formatDuration,
  type FilmClip,
  type FilmExport,
  type FilmPlayableCamera,
} from "@/lib/film/types";

interface Props {
  gameId: string;
  teamId: string;
  teamName: string;
  opponentName: string;
  state: GameState;
  cameras: FilmPlayableCamera[];
  initialClips: FilmClip[];
  initialExports: FilmExport[];
  playerNames: Record<string, string>;
  /** Admin/Coach: sync cameras, adjust plays, set the play window. */
  canSync: boolean;
  /** Admin/Coach/Stat Keeper: make custom clips. */
  canClip: boolean;
  /** Open on this logged play (from a player page link). */
  initialPlayId?: number | null;
  /** Start with the player filter set to this roster id. */
  initialPlayer?: string | null;
}

type Filter = "all" | "td" | "turnover" | "penalty" | "clips";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All plays" },
  { value: "td", label: "Touchdowns" },
  { value: "turnover", label: "Turnovers" },
  { value: "penalty", label: "Penalties" },
  { value: "clips", label: "Clips" },
];
const RATES = [1, 0.5, 0.25];

/**
 * Pass or run, for the play type filter. Tries count by how they were run (a
 * passer means a pass); legacy coverage sacks were pass plays. Penalties,
 * punts and kicked tries are neither.
 */
function passOrRun(e: Play): "pass" | "run" | null {
  if (e.playType === "pass" || e.playType === "coverage_sack") return "pass";
  if (e.playType === "run") return "run";
  if (e.isPointAfter || e.isOvertimeConversion) return e.passer ? "pass" : e.rusher ? "run" : null;
  return null;
}

/** Switching cameras while playing backs up this much. */
const SWITCH_BACKUP_MS = 2000;

/** Skip buttons under the video, in seconds. */
const SKIPS = [-30, -10, -5, 5, 10, 30] as const;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body;
}

function clock(seconds: number): string {
  return formatDuration(Math.max(0, seconds) * 1000) || "0:00";
}

function signedSeconds(ms: number): string {
  const s = ms / 1000;
  return `${s >= 0 ? "+" : "−"}${Math.abs(s).toFixed(1)}s`;
}

export default function FilmReview(props: Props) {
  const { teamName, opponentName, playerNames, canSync, canClip } = props;
  // Local copy: setting a snap from film updates the game.
  const [state, setGameState] = useState(props.state);
  const supabase = useMemo(() => createClient(), []);
  const plays = useMemo(() => state?.plays ?? [], [state]);
  const names = useMemo(() => ({ team: teamName, opponent: opponentName }), [teamName, opponentName]);

  const [cameras, setCameras] = useState(props.cameras);
  // A link to one play opens it on the first camera that recorded it.
  const [opening] = useState(() => {
    const entry = props.initialPlayId != null ? plays.find((e) => e.id === props.initialPlayId) : undefined;
    if (!entry) return null;
    const item = buildPlayItems(plays, props.initialClips).find(
      (p) => p.id === entry.id,
    );
    if (!item) return null;
    for (const c of props.cameras) {
      const b = cameraBaseMs(c, plays);
      if (b !== null && onCamera(c, b, item.startAt, item.endAt)) {
        return { key: item.key, cameraId: c.id, seconds: videoSecondsAt(c, b, item.startAt) };
      }
    }
    return { key: item.key, cameraId: null, seconds: null };
  });
  // `camera` is the file playing now; `angle` is the camera it belongs to.
  // An angle's files play back to back by their recording times.
  const [cameraId, setCameraId] = useState(opening?.cameraId ?? props.cameras[0].id);
  const camera = cameras.find((c) => c.id === cameraId) ?? cameras[0];
  const angles = useMemo(() => groupAngles(cameras, plays), [cameras, plays]);
  const angle = angles.find((a) => a.parts.some((p) => p.camera.id === camera.id)) ?? null;
  const base = angle?.parts.find((p) => p.camera.id === camera.id)?.base ?? null;
  const angleName = angle?.name ?? camera.name;

  const [clips, setClips] = useState(props.initialClips);
  const [exports, setExports] = useState(props.initialExports);

  const playItems = useMemo(
    () => buildPlayItems(plays, clips),
    [plays, clips],
  );
  const clipItems = useMemo(() => buildClipItems(clips), [clips]);
  const timeline = useMemo(() => scorebugTimeline(state, teamName, opponentName), [state, teamName, opponentName]);
  // Plays with no logged time (added after the game, or logged before plays
  // had times): admins and coaches can set their snap from film.
  const untimedPlays = useMemo(() => {
    const out: { entry: Play; label: string }[] = [];
    let n = 0;
    for (const e of plays) {
      if (isMarker(e)) continue;
      n += 1;
      if (!e.recordedAt) out.push({ entry: e, label: playLabel(n, e) });
    }
    return out;
  }, [plays]);
  const untimed = untimedPlays.length;

  // ----- Filters -----
  const [filter, setFilter] = useState<Filter>("all");
  const [half, setHalf] = useState<"all" | "1" | "2" | "OT">("all");
  const [side, setSide] = useState<"all" | "team" | "opponent">("all");
  const [player, setPlayer] = useState(props.initialPlayer ?? "");
  const [playType, setPlayType] = useState<"all" | "pass" | "run">("all");
  const [down, setDown] = useState<"all" | "1" | "2" | "3" | "4">("all");
  const visible: FilmItem[] = useMemo(() => {
    if (filter === "clips") return clipItems;
    return playItems.filter(
      (p) =>
        (filter === "all" ||
          (filter === "td" && p.touchdown) ||
          (filter === "turnover" && p.turnover) ||
          (filter === "penalty" && p.penalty)) &&
        (half === "all" || String(p.entry.half ?? "") === half) &&
        (side === "all" || p.entry.possession === side) &&
        (!player || p.players.includes(player)) &&
        (playType === "all" || passOrRun(p.entry) === playType) &&
        // Tries aren't on a down.
        (down === "all" ||
          (!p.entry.isPointAfter && !p.entry.isOvertimeConversion && String(p.entry.down) === down)),
    );
  }, [filter, half, side, player, playType, down, playItems, clipItems]);
  const playersInGame = useMemo(() => {
    const ids = new Set(playItems.flatMap((p) => p.players));
    return [...ids].filter((id) => playerNames[id]).sort((a, b) => playerNames[a].localeCompare(playerNames[b]));
  }, [playItems, playerNames]);

  // ----- Player -----
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const pendingSeek = useRef<{ seconds: number; play: boolean } | null>(
    opening?.seconds != null ? { seconds: opening.seconds, play: true } : null,
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(opening?.key ?? null);
  const selected =
    playItems.find((p) => p.key === selectedKey) ?? clipItems.find((c) => c.key === selectedKey) ?? null;
  const [wholeGame, setWholeGame] = useState(false);
  const [loop, setLoop] = useState(false);
  const [rate, setRate] = useState(1);
  const [showBug, setShowBug] = useState(true);
  // One choice for both the on-screen scoreboard and downloads.
  const [bugPosition, setBugPosition] = useState<ScorebugPosition>("top-center");
  const [time, setTime] = useState(0);
  const [message, setMessage] = useState<string | null>(
    opening && opening.seconds == null ? "No camera recorded this play." : null,
  );

  const wall = base === null ? null : wallAtVideo(camera, base, time);
  const bug = wall === null ? null : scorebugAt(timeline, wall);
  const toVideo = (w: number) => (base === null ? 0 : videoSecondsAt(camera, base, w));
  const fileDurationS = camera.duration_ms / 1000;
  // The angle's own timeline: second 0 is when its first file starts.
  const toAngle = (w: number) => (angle ? (w - angle.startAt) / 1000 : 0);
  const durationS = angle ? (angle.endAt - angle.startAt) / 1000 : fileDurationS;
  const angleTime = wall === null ? time : toAngle(wall);

  function seekTo(seconds: number, play: boolean) {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.min(Math.max(0, seconds), fileDurationS);
    setTime(v.currentTime);
    if (play) void v.play().catch(() => {});
  }

  /** Show a moment on one of the angle's files, switching files if needed. */
  function goToPart(part: AnglePart<FilmPlayableCamera>, at: number, play: boolean) {
    const seconds = videoSecondsAt(part.camera, part.base, at);
    if (part.camera.id === camera.id) return seekTo(seconds, play);
    pendingSeek.current = { seconds, play };
    setCameraId(part.camera.id);
  }

  /** Show a moment on this angle, on whichever file recorded it. */
  function goToWall(at: number, play: boolean) {
    if (!angle) return;
    goToPart(partAt(angle, at), at, play);
  }

  function select(item: FilmItem) {
    setSelectedKey(item.key);
    setWholeGame(false);
    setMessage(null);
    void track("film_play", {
      teamId: props.teamId,
      gameId: props.gameId,
      detail: { item: item.kind, camera: angleName },
    });
    const part = angle ? partFor(angle, item.startAt, item.endAt) : null;
    if (!part) {
      setMessage(`${angleName} didn't record this one. Try another camera.`);
      return;
    }
    goToPart(part, item.startAt, true);
  }

  /** Skip back or ahead by `seconds`, keeping play/pause as it was. */
  function skip(seconds: number) {
    const v = videoRef.current;
    if (!v) return;
    if (wall === null || !angle) return seekTo(v.currentTime + seconds, !v.paused);
    const target = Math.min(Math.max(angle.startAt, wall + seconds * 1000), angle.endAt);
    // Looping a play would snap straight back; skipping out of it means look around.
    if (loop && !wholeGame && selected) {
      if (target < selected.startAt || target > selected.endAt) setLoop(false);
    }
    goToWall(target, !v.paused);
  }

  function step(delta: number) {
    const i = visible.findIndex((x) => x.key === selectedKey);
    const next = visible[i === -1 ? (delta > 0 ? 0 : visible.length - 1) : i + delta];
    if (next) select(next);
  }

  function switchAngle(name: string) {
    if (name === angleName) return;
    const next = angles.find((a) => a.name === name);
    if (!next) return;
    const v = videoRef.current;
    if (!v || base === null) return setCameraId(next.parts[0].camera.id);
    // Stay on the same moment (each camera started recording at a different
    // time). While playing, back up a little so the switch doesn't miss anything.
    const at = wallAtVideo(camera, base, v.currentTime) - (v.paused ? 0 : SWITCH_BACKUP_MS);
    const part = partAt(next, at);
    pendingSeek.current = { seconds: videoSecondsAt(part.camera, part.base, at), play: !v.paused };
    setCameraId(part.camera.id);
  }

  /** At the end of a file, carry on with the angle's next file. */
  function onEnded() {
    if (!angle) return;
    const next = nextPart(angle, camera.id);
    if (next) goToPart(next, next.startAt, true);
  }

  function onLoaded() {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = rate;
    const seek = pendingSeek.current;
    pendingSeek.current = null;
    if (seek) seekTo(seek.seconds, seek.play);
  }

  function onTimeUpdate() {
    const v = videoRef.current;
    if (!v) return;
    setTime(v.currentTime);
    // Only while the play is on this file (it may be on the angle's next one).
    if (!wholeGame && loop && selected && angle && partFor(angle, selected.startAt, selected.endAt)?.camera.id === camera.id) {
      const end = toVideo(selected.endAt);
      if (v.currentTime >= end) v.currentTime = Math.max(0, toVideo(selected.startAt));
    }
  }

  function changeRate(r: number) {
    setRate(r);
    if (videoRef.current) videoRef.current.playbackRate = r;
  }

  function fullscreen() {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (el.requestFullscreen) void el.requestFullscreen();
    else videoRef.current?.requestFullscreen?.();
  }

  // ----- Sync (Admin/Coach) -----
  const [syncOpen, setSyncOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // Across the whole angle: one file alone holds only some of the plays.
  const hourShift = !angle
    ? null
    : suggestHourShift(
        { recorded_start_at: null, duration_ms: angle.endAt - angle.startAt, nudge_ms: camera.nudge_ms },
        angle.startAt + camera.nudge_ms,
        playItems.map((p) => p.loggedAt),
      );

  async function saveNudge(nudgeMs: number) {
    setBusy("sync");
    setMessage(null);
    try {
      const v = videoRef.current;
      const res = await api<{ nudgeMs: number }>(`/api/film/cameras/${camera.id}`, {
        method: "PATCH",
        body: JSON.stringify({ nudgeMs }),
      });
      // The server syncs all of this camera's files together.
      setCameras((cs) => cs.map((c) => (c.name.trim() === angleName ? { ...c, nudge_ms: res.nudgeMs } : c)));
      // Keep the picture where it is; only the plays move.
      if (v) setTime(v.currentTime);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn't save the sync.");
    } finally {
      setBusy(null);
    }
  }

  // ----- Setting a play's snap from film (Admin/Coach) -----
  async function setSnapHere(entryId: number, label: string) {
    if (wall === null) return;
    setBusy("snap");
    setMessage(null);
    // Start from the saved game so nothing else is overwritten.
    const { data, error } = await supabase.from("rr_games").select("game_data").eq("id", props.gameId).single();
    if (error || !data) {
      setBusy(null);
      return setMessage(error?.message ?? "Couldn't load the game.");
    }
    const saved = data.game_data as GameState;
    const target = saved.plays.find((e) => e.id === entryId);
    if (!target) {
      setBusy(null);
      return setMessage("That play isn't in the game any more. Reload the page.");
    }
    const next: GameState = {
      ...saved,
      plays: saved.plays.map((e) => (e.id === entryId ? { ...e, ...timesFromFilmSnap(e, wall) } : e)),
    };
    const { error: saveError } = await supabase.from("rr_games").update({ game_data: next }).eq("id", props.gameId);
    setBusy(null);
    if (saveError) return setMessage(saveError.message);
    setGameState(next);
    setSelectedKey(`p${entryId}`);
    setMessage(`Snap for ${label} set at ${clock(angleTime)}.`);
  }

  // ----- Adjusting a play (Admin/Coach) -----
  async function adjustPlay(item: FilmPlayItem, edge: "start" | "end") {
    if (wall === null) return;
    const startAt = edge === "start" ? wall : item.startAt;
    const endAt = edge === "end" ? wall : item.endAt;
    if (endAt - startAt < 1000) {
      setMessage(edge === "start" ? "The start has to be before the end." : "The end has to be after the start.");
      return;
    }
    setBusy("adjust");
    setMessage(null);
    const existing = clips.find((c) => c.play_id !== null && Number(c.play_id) === item.id);
    const values = { start_at: new Date(startAt).toISOString(), end_at: new Date(endAt).toISOString() };
    const { data, error } = existing
      ? await supabase.from("rr_film_clips").update(values).eq("id", existing.id).select(CLIP_COLUMNS).single()
      : await supabase
          .from("rr_film_clips")
          .insert({ game_id: props.gameId, play_id: item.id, ...values })
          .select(CLIP_COLUMNS)
          .single();
    setBusy(null);
    if (error) return setMessage(error.message);
    setClips((cs) => [...cs.filter((c) => c.id !== (data as FilmClip).id), data as FilmClip]);
  }

  async function resetPlay(item: FilmPlayItem) {
    const existing = clips.find((c) => c.play_id !== null && Number(c.play_id) === item.id);
    if (!existing) return;
    setBusy("adjust");
    const { error } = await supabase.from("rr_film_clips").delete().eq("id", existing.id);
    setBusy(null);
    if (error) return setMessage(error.message);
    setClips((cs) => cs.filter((c) => c.id !== existing.id));
  }

  // ----- Custom clips (Admin/Coach/Stat Keeper) -----
  const [clipStart, setClipStart] = useState<number | null>(null);
  const [clipEnd, setClipEnd] = useState<number | null>(null);
  const [clipTitle, setClipTitle] = useState("");
  const [clipOpen, setClipOpen] = useState(false);

  async function saveClip() {
    if (clipStart === null || clipEnd === null) return;
    if (clipEnd - clipStart < 1000) return setMessage("The clip's end has to be after its start.");
    setBusy("clip");
    setMessage(null);
    const { data, error } = await supabase
      .from("rr_film_clips")
      .insert({
        game_id: props.gameId,
        title: clipTitle.trim().slice(0, 80) || "Clip",
        start_at: new Date(clipStart).toISOString(),
        end_at: new Date(clipEnd).toISOString(),
      })
      .select(CLIP_COLUMNS)
      .single();
    setBusy(null);
    if (error) return setMessage(error.message);
    setClips((cs) => [...cs, data as FilmClip]);
    setClipStart(null);
    setClipEnd(null);
    setClipTitle("");
    setClipOpen(false);
    setFilter("clips");
    setSelectedKey(`c${(data as FilmClip).id}`);
  }

  async function deleteClip(id: string) {
    if (!confirm("Delete this clip for everyone?")) return;
    const { error } = await supabase.from("rr_film_clips").delete().eq("id", id);
    if (error) return setMessage(error.message);
    setClips((cs) => cs.filter((c) => c.id !== id));
    if (selectedKey === `c${id}`) setSelectedKey(null);
  }

  // ----- Downloads -----
  const [withBug, setWithBug] = useState(true);
  // Cuts this person asked for that should save as soon as they're ready.
  const autoSave = useRef(new Set<string>());
  const inFlight = exports.some((e) => e.status === "queued" || e.status === "processing");
  useEffect(() => {
    if (!inFlight) return;
    const id = setInterval(async () => {
      try {
        const res = await api<{ exports: FilmExport[] }>(`/api/film/games/${props.gameId}/exports`);
        setExports(res.exports);
        for (const e of res.exports) {
          if (!autoSave.current.has(e.id)) continue;
          if (e.status === "ready") {
            autoSave.current.delete(e.id);
            saveExport(e.id);
          } else if (e.status === "failed") {
            autoSave.current.delete(e.id);
          }
        }
      } catch {
        // Try again on the next tick.
      }
    }, 3000);
    return () => clearInterval(id);
  }, [inFlight, props.gameId]);

  async function download(item: FilmItem) {
    setBusy("download");
    setMessage(null);
    try {
      // Reuses an identical cut anyone on the team already made.
      const res = await api<{ export: FilmExport }>("/api/film/exports", {
        method: "POST",
        body: JSON.stringify({
          // The file that recorded the play.
          cameraId: (angle && partFor(angle, item.startAt, item.endAt)?.camera.id) ?? camera.id,
          overlay: withBug,
          position: bugPosition,
          ...(item.kind === "play" ? { playId: item.id } : { clipId: item.id }),
        }),
      });
      setExports((list) => [res.export, ...list.filter((e) => e.id !== res.export.id)]);
      if (res.export.status === "ready") saveExport(res.export.id);
      else autoSave.current.add(res.export.id);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn't start the download.");
    } finally {
      setBusy(null);
    }
  }

  // The selected play or clip's cut on this camera with these scoreboard
  // settings, if anyone has made it (or is making it).
  const selectedPart = selected && angle ? partFor(angle, selected.startAt, selected.endAt) : null;
  const selectedCut = selected && selectedPart ? cutRange(selectedPart.camera, selectedPart.base, selected.startAt, selected.endAt) : null;
  const selectedExport = !selectedCut || !selectedPart
    ? null
    : (exports.find(
        (e) =>
          e.camera_id === selectedPart.camera.id &&
          e.start_ms === selectedCut.startMs &&
          e.end_ms === selectedCut.endMs &&
          e.overlay === withBug &&
          (!withBug || e.overlay_position === bugPosition) &&
          e.status !== "failed",
      ) ?? null);

  const cameraName = (id: string) => cameras.find((c) => c.id === id)?.name ?? "Camera";
  const describe = (p: FilmPlayItem) => {
    const who = p.players.map((id) => playerNames[id]).filter(Boolean).join(", ");
    return [describePlayType(p.entry), describeResult(p.entry, names), who].filter(Boolean).join(" · ");
  };
  const selectedPlay = selected?.kind === "play" ? selected : null;

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-4">
      {/* ---------- Video ----------
          Below lg this column dissolves into the page's one-column grid
          (display: contents), so the pinned block sticks for the whole page,
          play list included, instead of only while this column is in view. */}
      <div className="min-w-0 max-lg:contents lg:space-y-3">
        {/* Video, cameras and skip buttons stay pinned at the top while the
            plays, clip and download panels scroll underneath (not on short
            laptop screens, where the pinned video would leave no room). */}
        <div className="sticky top-0 z-20 -mx-3 space-y-2 bg-gray-950 px-3 pt-1 pb-2 shadow-[0_8px_12px_-8px_rgba(0,0,0,0.8)] sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0 [@media(min-width:1024px)_and_(max-height:799px)]:static">
          <div ref={stageRef} className="relative overflow-hidden rounded-lg bg-black" style={{ containerType: "inline-size" }}>
            <video
              key={camera.id}
              ref={videoRef}
              src={camera.videoUrl}
              poster={camera.thumbUrl ?? undefined}
              controls
              playsInline
              preload="metadata"
              className="block aspect-video w-full bg-black"
              onLoadedMetadata={onLoaded}
              onTimeUpdate={onTimeUpdate}
              onEnded={onEnded}
              onSeeked={() => videoRef.current && setTime(videoRef.current.currentTime)}
            />
            {showBug && bug && (
              <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ fontSize: "1.15cqw" }}>
                <ScorebugBar data={bug} position={bugPosition} />
              </div>
            )}
          </div>

          {/* Play markers along the whole game; hover or drag to see the time, tap to jump */}
          {angle && durationS > 0 && (
            <Scrubber
              durationS={durationS}
              time={angleTime}
              markers={playItems.flatMap((p) => {
                const s = toAngle(p.loggedAt);
                return s < 0 || s > durationS ? [] : [{ item: p, seconds: s }];
              })}
              selectedKey={selectedKey}
              describeAt={(s) => scorebugAt(timeline, angle.startAt + s * 1000).periodLabel}
              onSelect={(p) => select(p)}
              onSeek={(s) => {
                const v = videoRef.current;
                const at = angle.startAt + s * 1000;
                // Looping a play would snap straight back; scrubbing out of it means look around.
                if (loop && !wholeGame && selected) {
                  if (at < selected.startAt || at > selected.endAt) setLoop(false);
                }
                goToWall(at, v ? !v.paused : false);
              }}
            />
          )}

          {/* Cameras */}
          <div className="flex gap-2 overflow-x-auto pb-1">
            {angles.map((a) => {
              const thumb = a.parts.find((p) => p.camera.thumbUrl)?.camera.thumbUrl;
              return (
                <button
                  key={a.name}
                  type="button"
                  onClick={() => switchAngle(a.name)}
                  className={`flex shrink-0 items-center gap-2 rounded-lg border px-2.5 py-1 text-sm sm:px-2 sm:py-1.5 ${
                    a.name === angleName ? "border-blue-400 bg-blue-950" : "border-gray-700 bg-gray-900 hover:border-gray-500"
                  }`}
                >
                  {thumb && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumb} alt="" className="hidden h-8 w-14 rounded object-cover sm:block" />
                  )}
                  {a.name}
                </button>
              );
            })}
          </div>

          {/* Skip back / ahead */}
          <div className="grid grid-cols-6 gap-1 text-sm font-semibold">
            {SKIPS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => skip(d)}
                aria-label={d < 0 ? `Back ${-d} seconds` : `Ahead ${d} seconds`}
                className="rounded bg-gray-800 py-2 tabular-nums hover:bg-gray-700 active:bg-gray-600"
              >
                {d < 0 ? `« ${-d}s` : `${d}s »`}
              </button>
            ))}
          </div>

          {/* Now playing, with previous / next play */}
          <div className="flex items-center gap-2 text-sm">
            <button
              type="button"
              onClick={() => step(-1)}
              className="shrink-0 rounded bg-gray-800 px-3 py-1.5 hover:bg-gray-700"
              aria-label="Previous play"
            >
              ← Prev
            </button>
            <p className="min-w-0 flex-1 truncate text-center text-gray-300">
              {wholeGame
                ? "Whole game"
                : selected
                  ? selected.kind === "play"
                    ? `${selected.label}${selected.touchdown ? " · TD" : ""}${selected.safety ? " · Safety" : ""}${selected.tryPoints ? ` · +${selected.tryPoints}` : ""}${selected.turnover ? " · TO" : ""}`
                    : selected.title
                  : "Pick a play below"}
            </p>
            <button
              type="button"
              onClick={() => step(1)}
              className="shrink-0 rounded bg-gray-800 px-3 py-1.5 hover:bg-gray-700"
              aria-label="Next play"
            >
              Next →
            </button>
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-1.5 rounded bg-gray-800 px-3 py-1.5">
            <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} disabled={wholeGame} />
            Loop play
          </label>
          <div className="flex overflow-hidden rounded bg-gray-800">
            {RATES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => changeRate(r)}
                className={`px-2.5 py-1.5 ${rate === r ? "bg-blue-600" : "hover:bg-gray-700"}`}
              >
                {r}×
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 rounded bg-gray-800 px-3 py-1.5">
            <input type="checkbox" checked={showBug} onChange={(e) => setShowBug(e.target.checked)} />
            Show scoreboard
          </label>
          <select
            value={bugPosition}
            onChange={(e) => setBugPosition(e.target.value as ScorebugPosition)}
            aria-label="Scoreboard position"
            className="rounded bg-gray-800 px-2 py-1.5"
          >
            {SCOREBUG_POSITIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              setWholeGame((w) => !w);
              setSelectedKey(null);
            }}
            className={`rounded px-3 py-1.5 ${wholeGame ? "bg-blue-600" : "bg-gray-800 hover:bg-gray-700"}`}
          >
            Whole game
          </button>
          <button type="button" onClick={fullscreen} className="rounded bg-gray-800 px-3 py-1.5 hover:bg-gray-700">
            Full screen
          </button>
          <span className="ml-auto tabular-nums text-gray-400">
            {clock(angleTime)} / {clock(durationS)}
          </span>
        </div>

        {message && <p className="rounded bg-yellow-900/60 px-3 py-2 text-sm text-yellow-100">{message}</p>}

        {/* Selected play or clip */}
        {selected && !wholeGame && (
          <div className="space-y-3 rounded-lg bg-gray-900 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">{selected.kind === "play" ? selected.label : selected.title}</h2>
              <span className="text-xs text-gray-400">
                {clock((selected.endAt - selected.startAt) / 1000)} long
                {selectedPlay?.adjusted ? " · adjusted" : ""}
              </span>
            </div>
            {selectedPlay && <p className="text-sm text-gray-300">{describe(selectedPlay)}</p>}

            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={withBug} onChange={(e) => setWithBug(e.target.checked)} />
                Include scoreboard
              </label>
              {withBug && (
                // Same setting as the player's: the preview shows where it lands.
                <select
                  value={bugPosition}
                  onChange={(e) => setBugPosition(e.target.value as ScorebugPosition)}
                  aria-label="Scoreboard position in the download"
                  className="rounded bg-gray-800 px-2 py-1.5"
                >
                  {SCOREBUG_POSITIONS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              )}
              {selectedExport && selectedExport.status !== "ready" ? (
                <span className="rounded bg-blue-900 px-3 py-1.5 font-medium text-blue-100">
                  {selectedExport.status === "queued"
                    ? "Cutting the clip…"
                    : `Cutting the clip… ${selectedExport.progress}%`}
                </span>
              ) : (
                <button
                  type="button"
                  disabled={busy === "download"}
                  onClick={() => download(selected)}
                  className="rounded bg-blue-600 px-3 py-1.5 font-medium hover:bg-blue-500 disabled:opacity-50"
                  title={selectedExport ? "Already cut: saves right away" : "Cuts this clip, then saves it"}
                >
                  {busy === "download" ? "Starting…" : `Download from ${angleName}`}
                  {selectedExport && busy !== "download" && (
                    <span className="ml-1.5 text-xs font-normal text-blue-100">
                      · ready{selectedExport.size_bytes ? `, ${formatBytes(selectedExport.size_bytes)}` : ""}
                    </span>
                  )}
                </button>
              )}
              {canSync && selectedPlay && (
                <>
                  <button
                    type="button"
                    disabled={busy === "snap"}
                    onClick={() => setSnapHere(selectedPlay.id, selectedPlay.label)}
                    className="rounded bg-emerald-700 px-3 py-1.5 hover:bg-emerald-600"
                    title="Mark the snap at this moment; the play's window starts just before it"
                  >
                    Set snap here
                  </button>
                  <button
                    type="button"
                    disabled={busy === "adjust"}
                    onClick={() => adjustPlay(selectedPlay, "start")}
                    className="rounded bg-gray-800 px-3 py-1.5 hover:bg-gray-700"
                  >
                    Start here
                  </button>
                  <button
                    type="button"
                    disabled={busy === "adjust"}
                    onClick={() => adjustPlay(selectedPlay, "end")}
                    className="rounded bg-gray-800 px-3 py-1.5 hover:bg-gray-700"
                  >
                    End here
                  </button>
                  {selectedPlay.adjusted && (
                    <button type="button" onClick={() => resetPlay(selectedPlay)} className="text-gray-400 underline">
                      Reset
                    </button>
                  )}
                </>
              )}
              {canClip && selected.kind === "clip" && (
                <button type="button" onClick={() => deleteClip(selected.id)} className="text-red-400 underline">
                  Delete clip
                </button>
              )}
            </div>
          </div>
        )}

        {/* Make a clip */}
        {canClip && (
          <div className="rounded-lg bg-gray-900 p-3 text-sm">
            {!clipOpen ? (
              <button type="button" onClick={() => setClipOpen(true)} className="font-medium text-blue-400">
                + Make a clip
              </button>
            ) : (
              <div className="space-y-2">
                <p className="text-gray-300">Play the video, then mark where the clip starts and ends.</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => wall !== null && setClipStart(wall)}
                    className="rounded bg-gray-800 px-3 py-1.5 hover:bg-gray-700"
                  >
                    Mark start{clipStart !== null ? ` (${clock(toAngle(clipStart))})` : ""}
                  </button>
                  <button
                    type="button"
                    onClick={() => wall !== null && setClipEnd(wall)}
                    className="rounded bg-gray-800 px-3 py-1.5 hover:bg-gray-700"
                  >
                    Mark end{clipEnd !== null ? ` (${clock(toAngle(clipEnd))})` : ""}
                  </button>
                  <input
                    value={clipTitle}
                    onChange={(e) => setClipTitle(e.target.value)}
                    placeholder="Name (e.g. Goal-line stand)"
                    maxLength={80}
                    className="min-w-0 flex-1 rounded bg-gray-800 px-2 py-1.5"
                  />
                  <button
                    type="button"
                    disabled={clipStart === null || clipEnd === null || busy === "clip"}
                    onClick={saveClip}
                    className="rounded bg-blue-600 px-3 py-1.5 font-medium disabled:opacity-50"
                  >
                    Save clip
                  </button>
                  <button type="button" onClick={() => setClipOpen(false)} className="text-gray-400 underline">
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Sync (Admin/Coach) */}
        {canSync && (
          <div className="rounded-lg bg-gray-900 p-3 text-sm">
            <button type="button" onClick={() => setSyncOpen((o) => !o)} className="font-medium text-blue-400">
              {syncOpen ? "▾" : "▸"} Sync cameras and play length
            </button>
            {syncOpen && (
              <div className="mt-3 space-y-4">
                <div className="space-y-2">
                  <p className="text-gray-300">
                    <strong>{angleName}</strong>:{" "}
                    {camera.recorded_start_at
                      ? `clock from the video file, adjusted ${signedSeconds(camera.nudge_ms)}.`
                      : `the video file had no start time, so it needs a manual sync (now ${signedSeconds(camera.nudge_ms)}).`}
                  </p>
                  {hourShift !== null && (
                    <div className="rounded bg-yellow-900/60 p-2 text-yellow-100">
                      Most plays fall outside this video. The camera&apos;s clock looks {Math.abs(hourShift)} hour
                      {Math.abs(hourShift) === 1 ? "" : "s"} off.{" "}
                      <button
                        type="button"
                        disabled={busy === "sync"}
                        onClick={() => saveNudge(camera.nudge_ms + hourShift * 3_600_000)}
                        className="font-semibold underline"
                      >
                        Fix it
                      </button>
                    </div>
                  )}
                  <p className="text-gray-400">
                    Pick a play, scrub to its snap, then tap <strong>This is the snap</strong>. Each camera only needs
                    this once per game.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!selectedPlay || base === null || busy === "sync"}
                      onClick={() => selectedPlay && base !== null && saveNudge(nudgeForSnap(base, selectedPlay.startAt, time))}
                      className="rounded bg-blue-600 px-3 py-1.5 font-medium disabled:opacity-50"
                    >
                      This is the snap{selectedPlay ? ` of ${selectedPlay.label.split(" (")[0]}` : ""}
                    </button>
                    {[-1000, -100, 100, 1000].map((d) => (
                      <button
                        key={d}
                        type="button"
                        disabled={busy === "sync"}
                        onClick={() => saveNudge(camera.nudge_ms + d)}
                        className="rounded bg-gray-800 px-2.5 py-1.5 hover:bg-gray-700"
                        title={d > 0 ? "Plays happen later in this video" : "Plays happen earlier in this video"}
                      >
                        {d > 0 ? "+" : "−"}
                        {Math.abs(d) / 1000}s
                      </button>
                    ))}
                  </div>
                </div>

              </div>
            )}
          </div>
        )}
      </div>

      {/* ---------- Play list ---------- */}
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap gap-1.5 text-sm">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              className={`rounded-full px-3 py-1 ${filter === f.value ? "bg-blue-600" : "bg-gray-800 hover:bg-gray-700"}`}
            >
              {f.label}
              {f.value === "clips" && clipItems.length ? ` (${clipItems.length})` : ""}
            </button>
          ))}
        </div>
        {filter !== "clips" && (
          <div className="grid grid-cols-3 gap-1.5 text-sm">
            <select value={half} onChange={(e) => setHalf(e.target.value as typeof half)} className="w-full min-w-0 rounded bg-gray-800 px-2 py-1.5">
              <option value="all">Both halves</option>
              <option value="1">1st half</option>
              <option value="2">2nd half</option>
              <option value="OT">Overtime</option>
            </select>
            <select value={side} onChange={(e) => setSide(e.target.value as typeof side)} className="w-full min-w-0 rounded bg-gray-800 px-2 py-1.5">
              <option value="all">Both sides</option>
              <option value="team">{teamName} offense</option>
              <option value="opponent">{teamName} defense</option>
            </select>
            <select value={player} onChange={(e) => setPlayer(e.target.value)} className="w-full min-w-0 rounded bg-gray-800 px-2 py-1.5">
              <option value="">All players</option>
              {playersInGame.map((id) => (
                <option key={id} value={id}>
                  {playerNames[id]}
                </option>
              ))}
            </select>
            <select value={playType} onChange={(e) => setPlayType(e.target.value as typeof playType)} className="w-full min-w-0 rounded bg-gray-800 px-2 py-1.5">
              <option value="all">All play types</option>
              <option value="pass">Pass</option>
              <option value="run">Run</option>
            </select>
            <select value={down} onChange={(e) => setDown(e.target.value as typeof down)} className="w-full min-w-0 rounded bg-gray-800 px-2 py-1.5">
              <option value="all">All downs</option>
              <option value="1">1st down</option>
              <option value="2">2nd down</option>
              <option value="3">3rd down</option>
              <option value="4">4th down</option>
            </select>
            {(half !== "all" || side !== "all" || player || playType !== "all" || down !== "all") && (
              <button
                type="button"
                onClick={() => {
                  setHalf("all");
                  setSide("all");
                  setPlayer("");
                  setPlayType("all");
                  setDown("all");
                }}
                className="rounded bg-gray-700 px-2 py-1.5 hover:bg-gray-600"
              >
                Clear filters
              </button>
            )}
          </div>
        )}

        <ol className="space-y-1 lg:max-h-[70vh] lg:overflow-y-auto lg:pr-1">
          {visible.length === 0 && (
            <li className="rounded bg-gray-900 p-3 text-sm text-gray-400">
              {filter === "clips" ? "No clips yet." : "No plays match."}
            </li>
          )}
          {visible.map((item) => {
            const recorded = angle !== null && partFor(angle, item.startAt, item.endAt) !== null;
            return (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => select(item)}
                  className={`w-full rounded px-3 py-2 text-left text-sm ${
                    item.key === selectedKey ? "bg-blue-900 ring-1 ring-blue-400" : "bg-gray-900 hover:bg-gray-800"
                  } ${recorded ? "" : "opacity-50"}`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-medium">
                      {item.kind === "play" ? item.label : item.title}
                      {item.kind === "play" && <ScoringBadges item={item} />}
                      {item.kind === "play" && item.adjusted && (
                        <span className="ml-1.5 text-xs text-emerald-400" title="A coach set this play's start and end">
                          trimmed
                        </span>
                      )}
                      {item.kind === "play" && !item.adjusted && !item.snapLogged && (
                        <span className="ml-1.5 text-xs text-gray-500" title="No snap logged: the start is estimated">
                          ≈
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs text-gray-500">
                      {item.kind === "play"
                        ? `${item.entry.possession === "team" ? teamName : opponentName} ball`
                        : clock((item.endAt - item.startAt) / 1000)}
                    </span>
                  </div>
                  {item.kind === "play" && <div className="mt-0.5 text-xs text-gray-400">{describe(item)}</div>}
                  {!recorded && <div className="mt-0.5 text-xs text-gray-500">Not on {angleName}</div>}
                </button>
              </li>
            );
          })}
        </ol>
        {untimed > 0 && filter !== "clips" && !canSync && (
          <p className="text-xs text-gray-500">
            {untimed} play{untimed === 1 ? " has" : "s have"} no logged time, so {untimed === 1 ? "it isn't" : "they aren't"} on
            film yet. A coach can set {untimed === 1 ? "its" : "their"} snap.
          </p>
        )}
        {untimed > 0 && filter !== "clips" && canSync && (
          <div className="rounded-lg bg-gray-900 p-3 text-sm">
            <p className="font-semibold">Plays without a time ({untimed})</p>
            <p className="mb-2 text-xs text-gray-400">
              Added after the game, so they aren&apos;t on film yet. Play the video to the snap, then tap the play.
            </p>
            <ul className="space-y-1.5">
              {untimedPlays.map(({ entry, label }) => (
                <li key={entry.id} className="flex items-center justify-between gap-2 rounded bg-gray-800 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block font-medium">{label}</span>
                    <span className="block truncate text-xs text-gray-400">
                      {[describePlayType(entry), describeResult(entry, names)].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={busy === "snap" || wall === null}
                    onClick={() => setSnapHere(entry.id, label)}
                    className="shrink-0 rounded bg-emerald-700 px-3 py-1.5 font-semibold hover:bg-emerald-600 disabled:opacity-50"
                  >
                    Snap at {clock(angleTime)}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Downloads */}
        <div className="rounded-lg bg-gray-900 p-3">
          <h2 className="mb-2 text-sm font-semibold">Downloads</h2>
          {exports.length === 0 ? (
            <p className="text-sm text-gray-400">
              Pick a play or clip and tap Download. Files are kept for 30 days.
            </p>
          ) : (
            <ul className="space-y-2 text-sm">
              {exports.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate" title={e.file_name}>
                      {e.file_name.replace(/\.mp4$/, "")}
                    </div>
                    <div className="text-xs text-gray-500">
                      {cameraName(e.camera_id)}
                      {e.overlay ? " · scoreboard" : ""}
                      {e.status === "ready" && e.size_bytes ? ` · ${formatBytes(e.size_bytes)}` : ""}
                      {e.status === "failed" && e.error ? ` · ${e.error}` : ""}
                    </div>
                  </div>
                  {e.status === "ready" ? (
                    <a
                      href={`/api/film/exports/${e.id}?download=1`}
                      className="shrink-0 rounded bg-blue-600 px-3 py-1 font-medium hover:bg-blue-500"
                    >
                      Save
                    </a>
                  ) : e.status === "failed" ? (
                    <span className="shrink-0 text-red-400">Failed</span>
                  ) : (
                    <span className="shrink-0 text-gray-400">
                      {e.status === "queued" ? "Starting…" : `Cutting ${e.progress}%`}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/** Save a finished cut: the link redirects to the file with a download name. */
function saveExport(id: string) {
  const a = document.createElement("a");
  a.href = `/api/film/exports/${id}?download=1`;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

interface ScrubMarker {
  item: FilmPlayItem;
  seconds: number;
}

/**
 * The whole game as a strip of play markers. Hovering (or dragging a finger)
 * shows the time there and the play under the pointer; a tap on a marker
 * opens that play, anywhere else jumps the video there.
 */
/** TD, safety, good try and turnover tags beside a play's label. */
function ScoringBadges({ item }: { item: FilmPlayItem }) {
  const badge = "ml-1.5 rounded px-1.5 py-0.5 align-middle text-xs font-bold";
  return (
    <>
      {item.touchdown && <span className={`${badge} bg-amber-400/15 text-amber-400`}>TD</span>}
      {item.safety && <span className={`${badge} bg-amber-400/15 text-amber-400`}>SAFETY</span>}
      {item.tryPoints > 0 && <span className={`${badge} bg-emerald-400/15 text-emerald-400`}>+{item.tryPoints}</span>}
      {item.turnover && <span className={`${badge} bg-red-400/15 text-red-400`}>TO</span>}
      {item.flag && <span className={`${badge} bg-yellow-300/15 text-yellow-300`}>FLAG</span>}
    </>
  );
}

function Scrubber({
  durationS,
  time,
  markers,
  selectedKey,
  describeAt,
  onSelect,
  onSeek,
}: {
  durationS: number;
  time: number;
  markers: ScrubMarker[];
  selectedKey: string | null;
  describeAt: (seconds: number) => string | null;
  onSelect: (item: FilmPlayItem) => void;
  onSeek: (seconds: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; width: number; dragging?: boolean } | null>(null);
  const drag = useRef<{ moved: boolean; startX: number } | null>(null);

  const secondsAt = (x: number, width: number) => Math.min(Math.max(0, x / width), 1) * durationS;
  const point = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.min(Math.max(0, e.clientX - r.left), r.width), width: r.width };
  };
  // The marker within 6px of the pointer, if any.
  const markerNear = (x: number, width: number) => {
    let best: ScrubMarker | null = null;
    let bestD = 6;
    for (const m of markers) {
      const d = Math.abs((m.seconds / durationS) * width - x);
      if (d <= bestD) {
        best = m;
        bestD = d;
      }
    }
    return best;
  };

  // While dragging, follow the pointer exactly; otherwise snap to a marker under it.
  const near = hover && !hover.dragging ? markerNear(hover.x, hover.width) : null;
  const hoverS = !hover ? 0 : near ? near.seconds : secondsAt(hover.x, hover.width);
  const detail = !hover ? null : near ? near.item.label : describeAt(hoverS);

  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label="Game timeline"
      aria-valuemin={0}
      aria-valuemax={Math.round(durationS)}
      aria-valuenow={Math.round(time)}
      aria-valuetext={clock(time)}
      className="relative mt-1 cursor-pointer touch-none py-1.5 outline-none select-none focus-visible:ring-2 focus-visible:ring-blue-400"
      onPointerMove={(e) => {
        const p = point(e);
        const d = drag.current;
        if (d && Math.abs(e.clientX - d.startX) > 4) d.moved = true;
        setHover({ ...p, dragging: d?.moved });
        if (d?.moved) onSeek(secondsAt(p.x, p.width));
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse" && !drag.current) setHover(null);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { moved: false, startX: e.clientX };
        setHover(point(e));
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        const p = point(e);
        if (d && !d.moved) {
          const m = markerNear(p.x, p.width);
          if (m) onSelect(m.item);
          else onSeek(secondsAt(p.x, p.width));
        }
        // Fingers don't hover: hide the label once lifted.
        if (e.pointerType !== "mouse") setHover(null);
        else setHover(p);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setHover(null);
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 30 : 5;
        if (e.key === "ArrowLeft") onSeek(Math.max(0, time - step));
        else if (e.key === "ArrowRight") onSeek(Math.min(durationS, time + step));
        else if (e.key === "Home") onSeek(0);
        else if (e.key === "End") onSeek(durationS);
        else return;
        e.preventDefault();
      }}
    >
      <div className="relative h-3 rounded bg-gray-800">
        {/* Played so far */}
        <div className="absolute inset-y-0 left-0 rounded-l bg-gray-700" style={{ width: `${(time / durationS) * 100}%` }} />
        {markers.map(({ item: p, seconds }) => (
          <div
            key={p.key}
            className={`absolute top-0 h-3 w-[3px] -translate-x-1/2 ${
              p.touchdown || p.safety ? "bg-amber-400" : p.turnover ? "bg-red-500" : p.tryPoints ? "bg-emerald-400" : "bg-gray-400"
            } ${p.key === selectedKey || p.key === near?.item.key ? "ring-2 ring-white" : ""}`}
            style={{ left: `${(seconds / durationS) * 100}%` }}
          />
        ))}
        {hover && (
          <div
            className="pointer-events-none absolute top-0 h-3 w-px bg-white/70"
            style={{ left: `${(hoverS / durationS) * 100}%` }}
          />
        )}
        <div className="absolute top-0 h-3 w-0.5 bg-blue-400" style={{ left: `${(time / durationS) * 100}%` }} />
      </div>
      {hover && (
        <div
          className="pointer-events-none absolute bottom-full z-30 mb-1 max-w-[16rem] -translate-x-1/2 rounded-md bg-gray-900/95 px-2 py-1 text-center text-xs whitespace-nowrap shadow-lg ring-1 ring-gray-700"
          style={{
            left: `clamp(4.5rem, ${(hoverS / durationS) * 100}%, calc(100% - 4.5rem))`,
          }}
        >
          <div className="font-bold text-white tabular-nums">{clock(hoverS)}</div>
          {detail && <div className="truncate text-gray-300">{detail}</div>}
        </div>
      )}
    </div>
  );
}
