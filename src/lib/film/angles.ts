// Camera angles. A camera often splits one recording across several files
// (Cam1-REC_0001.MP4, Cam1-REC_0002.MP4, …). Each file is its own
// rr_film_cameras row; rows with the same name are one angle, and the film
// screen plays an angle's files back to back by their recording times.
//
// All parts of an angle share the camera's clock, so they share one nudge.

import { cameraBaseMs, wallAtVideo, type SyncCamera } from "./sync";
import type { Play } from "@/lib/types";

/** The camera number in a file name: "Cam1-REC_0002.MP4" → 1, "camera_3.mov" → 3. */
export function cameraNumberFromFile(fileName: string | null | undefined): number | null {
  const m = /(?:^|[^a-z])cam(?:era)?[\s_.-]*0*(\d{1,2})(?!\d)/i.exec(String(fileName ?? ""));
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 99 ? n : null;
}

/** "Camera 1" for Cam1-… files, or null when the name has no camera number. */
export function cameraNameFromFile(fileName: string | null | undefined): string | null {
  const n = cameraNumberFromFile(fileName);
  return n === null ? null : `Camera ${n}`;
}

/** A game can have this many angles… */
export const MAX_ANGLES = 8;
/** …and this many files across them. */
export const MAX_CAMERA_FILES = 40;

/** Distinct angle names among a game's camera rows. */
export function angleCount(cameras: { name: string }[]): number {
  return new Set(cameras.map((c) => c.name.trim())).size;
}

export interface AnglePart<C> {
  camera: C;
  /** Wall time of the file's video second 0, before the nudge. */
  base: number;
  /** Wall time the file covers, nudge applied. */
  startAt: number;
  endAt: number;
}

export interface Angle<C> {
  name: string;
  /** Files in recording order. */
  parts: AnglePart<C>[];
  startAt: number;
  endAt: number;
}

type AngleCamera = SyncCamera & { id: string; name: string; duration_ms: number | null };

/** "Camera 2" before "Camera 10"; otherwise the order the cameras came in. */
function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/** Groups camera files into angles. Files with no usable time or length are left out. */
export function groupAngles<C extends AngleCamera>(cameras: C[], plays: Play[]): Angle<C>[] {
  const byName = new Map<string, AnglePart<C>[]>();
  for (const camera of cameras) {
    const base = cameraBaseMs(camera, plays);
    if (base === null || !camera.duration_ms) continue;
    const startAt = wallAtVideo(camera, base, 0);
    const part = { camera, base, startAt, endAt: startAt + camera.duration_ms };
    const name = camera.name.trim();
    byName.set(name, [...(byName.get(name) ?? []), part]);
  }
  return [...byName.entries()]
    .map(([name, parts]) => {
      parts.sort((a, b) => a.startAt - b.startAt);
      return {
        name,
        parts,
        startAt: parts[0].startAt,
        endAt: Math.max(...parts.map((p) => p.endAt)),
      };
    })
    .sort((a, b) => compareNames(a.name, b.name));
}

/**
 * The file to show at a wall time: the one recording then, else the next one
 * to start (in a gap between files), else the last.
 */
export function partAt<C>(angle: Angle<C>, wall: number): AnglePart<C> {
  const covering = angle.parts.filter((p) => p.startAt <= wall && wall < p.endAt);
  // Overlapping files: the one that started last has the freshest picture.
  if (covering.length > 0) return covering[covering.length - 1];
  return angle.parts.find((p) => p.startAt > wall) ?? angle.parts[angle.parts.length - 1];
}

/** The file that recorded most of a time range, or null if none recorded any of it. */
export function partFor<C>(angle: Angle<C>, startAt: number, endAt: number): AnglePart<C> | null {
  let best: AnglePart<C> | null = null;
  let bestOverlap = 0;
  for (const p of angle.parts) {
    const overlap = Math.min(endAt, p.endAt) - Math.max(startAt, p.startAt);
    if (overlap > bestOverlap) {
      best = p;
      bestOverlap = overlap;
    }
  }
  return best;
}

/** The file after this one in the angle, if any. */
export function nextPart<C extends { id: string }>(angle: Angle<C>, cameraId: string): AnglePart<C> | null {
  const i = angle.parts.findIndex((p) => p.camera.id === cameraId);
  return i === -1 ? null : (angle.parts[i + 1] ?? null);
}
