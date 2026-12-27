// Pure helpers for the film worker (no I/O), unit-tested from the repo root.

/** Cloud Storage object paths for a camera. Prefixes drive the bucket's lifecycle rules. */
export function objectPaths(teamId, gameId, cameraId, sourceName = "") {
  const ext = (/\.([a-z0-9]{2,4})$/i.exec(sourceName)?.[1] ?? "mp4").toLowerCase();
  const base = `${teamId}/${gameId}/${cameraId}`;
  return {
    original: `originals/${base}.${ext}`,
    proxy: `review/${base}.mp4`,
    thumb: `thumbs/${base}.jpg`,
  };
}

/** Parses an ffmpeg frame rate like "30000/1001" or "30/1". */
export function parseFrameRate(rate) {
  if (!rate || typeof rate !== "string") return null;
  const [n, d = "1"] = rate.split("/");
  const value = Number(n) / Number(d);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 1000) / 1000 : null;
}

/**
 * Recording details from `ffprobe -show_format -show_streams` JSON.
 * Mevo files carry the recording start in `creation_time` (as VeloCut uses).
 */
export function probeDetails(probe) {
  const streams = probe?.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video") ?? null;
  const format = probe?.format ?? {};
  const creation =
    format.tags?.creation_time ?? video?.tags?.creation_time ?? null;
  const startMs = creation ? Date.parse(creation) : NaN;
  const seconds = Number(format.duration ?? video?.duration);
  return {
    recordedStartAt: Number.isFinite(startMs) ? new Date(startMs).toISOString() : null,
    durationMs: Number.isFinite(seconds) ? Math.round(seconds * 1000) : null,
    width: video?.width ?? null,
    height: video?.height ?? null,
    fps: parseFrameRate(video?.avg_frame_rate) ?? parseFrameRate(video?.r_frame_rate),
    hasAudio: streams.some((s) => s.codec_type === "audio"),
  };
}

/**
 * ffmpeg arguments for the 720p review copy: H.264 ~2.5 Mbps with a keyframe
 * every second (whatever the frame rate) so jumping to a play is instant, and
 * faststart so playback begins before the whole file loads.
 */
export function proxyArgs(input, output, { hasAudio = true } = {}) {
  return [
    "-hide_banner", "-nostdin", "-y",
    "-i", input,
    "-map", "0:v:0",
    ...(hasAudio ? ["-map", "0:a:0"] : []),
    "-vf", "scale=-2:720",
    "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-pix_fmt", "yuv420p",
    "-b:v", "2500k", "-maxrate", "3000k", "-bufsize", "5000k",
    "-force_key_frames", "expr:gte(t,n_forced*1)", "-sc_threshold", "0",
    ...(hasAudio ? ["-c:a", "aac", "-b:a", "96k", "-ac", "2"] : []),
    "-movflags", "+faststart",
    "-progress", "pipe:1", "-nostats",
    output,
  ];
}

/** ffmpeg arguments for one 640px-wide thumbnail, taken a minute in (or halfway for short files). */
export function thumbArgs(input, output, durationMs) {
  const at = durationMs ? Math.min(60, durationMs / 2000) : 0;
  return [
    "-hide_banner", "-nostdin", "-y",
    "-ss", at.toFixed(1), "-i", input,
    "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4",
    output,
  ];
}

/** Percent done from an ffmpeg `-progress` line (out_time_us / out_time_ms are both microseconds). */
export function progressFromLine(line, durationMs) {
  const m = /^out_time_(?:us|ms)=(\d+)$/.exec(line.trim());
  if (!m || !durationMs) return null;
  const pct = Math.floor(Number(m[1]) / 1000 / durationMs * 100);
  return Math.max(0, Math.min(99, pct));
}

/** Google Drive's md5Checksum (hex) vs Cloud Storage's md5Hash (base64). */
export function md5Matches(driveHex, gcsBase64) {
  if (!driveHex || !gcsBase64) return null; // can't tell
  return Buffer.from(gcsBase64, "base64").toString("hex") === driveHex.toLowerCase();
}

/** Google's "try again" answers: rate limits and server-side errors. */
export function isTransientStatus(status) {
  return status === 429 || status >= 500;
}

/**
 * Runs a request, retrying on Google's transient errors (429, 5xx) and on
 * network failures, after 2 s, 5 s and 15 s. A brief Cloud Run outage
 * ("503 The service is currently unavailable") otherwise left a camera
 * failed without ever starting. Returns the last response either way.
 */
export async function fetchWithRetry(
  doFetch,
  { waits = [2000, 5000, 15000], sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {},
) {
  for (let i = 0; ; i++) {
    let res;
    try {
      res = await doFetch();
    } catch (err) {
      if (i >= waits.length) throw err;
      await sleep(waits[i]);
      continue;
    }
    if (res.ok || !isTransientStatus(res.status) || i >= waits.length) return res;
    await sleep(waits[i]);
  }
}

/** Keep error text short enough to show in the app. */
export function shortError(err) {
  const text = err instanceof Error ? err.message : String(err);
  return text.length > 500 ? `${text.slice(0, 497)}...` : text;
}

/** True for files we import as camera film (same rule as the app). */
export function isVideoFile(file) {
  if (file?.mimeType?.startsWith("video/")) return true;
  return /\.(mp4|mov|m4v)$/i.test(file?.name ?? "");
}

/** Minimum quiet time after a file's last change before the watcher imports it. */
export const SETTLE_MS = 2 * 60_000;

/**
 * Whether a Drive file has finished uploading. Drive only reports an MD5 once a
 * file's content is complete; waiting a couple of minutes after the last change
 * also skips files a sync client is still rewriting.
 */
export function readyToImport(file, now = Date.now()) {
  if (!isVideoFile(file)) return false;
  if (!file.md5Checksum || !(Number(file.size) > 0)) return false;
  const changed = Date.parse(file.modifiedTime ?? "");
  return Number.isFinite(changed) && now - changed >= SETTLE_MS;
}

/** Files a watch should import now: finished videos not already in the game, up to the camera limit. */
export function filesToImport(files, importedIds, cameraCount, maxCameras, now = Date.now()) {
  const room = Math.max(0, maxCameras - cameraCount);
  return files
    .filter((f) => !importedIds.has(f.id) && readyToImport(f, now))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .slice(0, room);
}

// ---------- Camera angles ----------
// A camera splits a long recording across files (Cam1-REC_0001.MP4,
// Cam1-REC_0002.MP4, …). Files from the same camera get the same name, and
// the app plays them as one angle. Same rules as src/lib/film/angles.ts.

export const MAX_ANGLES = 8;
export const MAX_CAMERA_FILES = 40;

/** The camera number in a file name: "Cam1-REC_0002.MP4" → 1, "camera_3.mov" → 3. */
export function cameraNumberFromFile(fileName) {
  const m = /(?:^|[^a-z])cam(?:era)?[\s_.-]*0*(\d{1,2})(?!\d)/i.exec(String(fileName ?? ""));
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 99 ? n : null;
}

/**
 * Names new files by camera: "Camera N" for CamN files, otherwise the next
 * unused "Camera N". Skips files that would go past the angle or file limits.
 * `existing` is the game's camera rows ({ name }).
 */
export function planCameraImports(files, existing, now = Date.now()) {
  const imported = new Set(existing.map((c) => c.drive_file_id).filter(Boolean));
  const picks = filesToImport(files, imported, existing.length, MAX_CAMERA_FILES, now);
  const angles = new Set(existing.map((c) => String(c.name).trim()));
  const taken = new Set([...angles].map((n) => /^Camera (\d+)$/.exec(n)?.[1]).filter(Boolean).map(Number));
  for (const f of picks) {
    const n = cameraNumberFromFile(f.name);
    if (n !== null) taken.add(n);
  }
  const out = [];
  for (const f of picks) {
    let n = cameraNumberFromFile(f.name);
    if (n === null) {
      n = 1;
      while (taken.has(n)) n++;
      taken.add(n);
    }
    const name = `Camera ${n}`;
    if (!angles.has(name)) {
      if (angles.size >= MAX_ANGLES) continue;
      angles.add(name);
    }
    out.push({ file: f, name, position: n - 1 });
  }
  return out;
}

// ---------- Film inbox: game folder names ----------

/** Lowercase letters and digits only, for loose name matching. */
export function squash(text) {
  return String(text ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isoDate(y, m, d) {
  const year = y < 100 ? 2000 + y : y;
  const date = new Date(Date.UTC(year, m - 1, d));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

/** "12-2-26", "12-02-2026", "2026-12-02" (also with dots) → "2026-12-02". */
export function parseFolderDate(text) {
  const parts = String(text).split(/[-.]/).map((p) => p.trim());
  if (parts.length !== 3 || !parts.every((p) => /^\d{1,4}$/.test(p))) return null;
  const [a, b, c] = parts.map(Number);
  if (parts[0].length === 4) return isoDate(a, b, c); // year first
  if (parts[2].length === 2 || parts[2].length === 4) return isoDate(c, a, b); // US month-day-year
  return null;
}

/**
 * Parses a game folder name: [<code>_]<date>_<opponent>[_<n>].
 * Inside a team folder (teamCode given) the code is optional; at the top of the
 * inbox it's required. The opponent may contain underscores ("mount_si").
 * Returns { code, date, opponent, game } or { error } with a reason a coach can act on.
 */
export function parseGameFolderName(name, { teamCode } = {}) {
  const parts = String(name ?? "").trim().split(/_+/).filter(Boolean);
  const example = teamCode
    ? "Use date_opponent_#, e.g. 12-2-26_monroe_1."
    : "Put game folders in the team's folder, named like 12-2-26_monroe_1.";
  let code = teamCode ?? null;
  // A leading team code is allowed (and checked) inside a team folder.
  if (parts.length && !parseFolderDate(parts[0])) {
    const given = squash(parts[0]);
    if (teamCode && given !== teamCode) {
      return { error: `This folder is in the ${teamCode} folder but starts with "${parts[0]}". ${example}` };
    }
    code = given;
    parts.shift();
  }
  if (!code || parts.length < 2) return { error: `Name doesn't follow the pattern. ${example}` };
  const date = parseFolderDate(parts[0]);
  if (!date) return { error: `"${parts[0]}" isn't a date like 12-2-26. ${example}` };
  let rest = parts.slice(1);
  let game = 1;
  if (rest.length > 1 && /^\d{1,2}$/.test(rest.at(-1))) {
    game = Number(rest.at(-1));
    rest = rest.slice(0, -1);
  }
  const opponent = rest.join(" ").trim();
  if (!squash(opponent) || game < 1) return { error: `Name doesn't follow the pattern. ${example}` };
  return { code, date, opponent, game };
}

/**
 * Which linked team a top-level inbox folder belongs to, if it's a team folder:
 * its name is the team's code or name, or ends with the code ("Woodinville JV").
 */
export function teamForFolder(folderName, teams) {
  // A season year doesn't change the team: "Varsity 2026" is the Varsity folder.
  const name = parseFolderDate(folderName) ? squash(folderName) : squash(folderName).replace(/(19|20)\d\d$/, "");
  if (!name) return null;
  return (
    teams.find((t) => name === t.code || name === squash(t.name)) ??
    teams.find((t) => t.code.length >= 2 && name.endsWith(t.code) && !parseFolderDate(folderName)) ??
    null
  );
}

// Words that don't tell opponents apart: school words and team levels.
const FILLER_WORDS = new Set(["the", "high", "school", "hs", "academy", "prep", "jv", "varsity", "frosh", "freshman"]);
// Common spellings of the same word, folded to one form.
const SAME_WORD = { mount: "mt", saint: "st", fort: "ft" };

/**
 * An opponent name reduced to what identifies it: lowercase words without
 * punctuation, abbreviations folded ("Mount" = "Mt", "Saint" = "St"), school
 * and level words dropped ("High School", "JV", "C-Team").
 */
export function opponentKey(text) {
  const words = String(text ?? "")
    .toLowerCase()
    .replace(/\bc[\s_-]*team\b/g, " ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => SAME_WORD[w] ?? w);
  const kept = words.filter((w) => !FILLER_WORDS.has(w));
  return (kept.length ? kept : words).join("");
}

/** Edits (insert, delete, change one letter) to turn a into b. */
export function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * How well a folder's opponent matches a logged opponent: 2 = the same once
 * spelling is normalized ("Mount-Si" = "Mt. Si" = "Mt Si JV"), 1 = a small typo
 * ("Bothel" ~ "Bothell"; one letter off, two for long names), 0 = different.
 */
export function opponentMatchScore(folderOpponent, gameOpponent) {
  const a = opponentKey(folderOpponent);
  const b = opponentKey(gameOpponent);
  if (!a || !b) return 0;
  if (a === b) return 2;
  const shorter = Math.min(a.length, b.length);
  const allowed = shorter >= 9 ? 2 : shorter >= 5 ? 1 : 0;
  return allowed && editDistance(a, b) <= allowed ? 1 : 0;
}

/** Loose opponent match: "monroe" ~ "Monroe HS", "Mount-Si" ~ "Mt. Si", "Bothel" ~ "Bothell". */
export function opponentMatches(folderOpponent, gameOpponent) {
  return opponentMatchScore(folderOpponent, gameOpponent) > 0;
}

/** A game's calendar date where the team plays (Pacific time). */
export function localGameDate(gameDate, timeZone = "America/Los_Angeles") {
  const t = Date.parse(gameDate);
  if (!Number.isFinite(t)) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

/**
 * Picks the scorekeeper's game for a parsed folder name from the team's games
 * ({ id, game_date, opponent_name, created_at }). Returns { gameId } or { error }.
 */
export function matchGame(parsed, games, timeZone = "America/Los_Angeles") {
  const sameDay = games.filter((g) => localGameDate(g.game_date, timeZone) === parsed.date);
  const [y, m, d] = parsed.date.split("-").map(Number);
  const when = `${m}/${d}/${String(y).slice(2)}`;
  if (sameDay.length === 0) return { error: `No game logged on ${when} yet. It'll match once the scorekeeper creates it.` };
  // Exact (normalized) matches win over typo matches.
  const scored = sameDay.map((g) => ({ g, score: opponentMatchScore(parsed.opponent, g.opponent_name) }));
  const best = Math.max(0, ...scored.map((x) => x.score));
  const matches = scored
    .filter((x) => best > 0 && x.score === best)
    .map((x) => x.g)
    .sort((a, b) => Date.parse(a.game_date) - Date.parse(b.game_date) || Date.parse(a.created_at) - Date.parse(b.created_at));
  if (matches.length === 0) {
    const names = [...new Set(sameDay.map((g) => g.opponent_name))].join(", ");
    return { error: `No game against "${parsed.opponent}" on ${when}. Games that day: ${names}.` };
  }
  if (parsed.game > matches.length) {
    return { error: `Only ${matches.length} game${matches.length === 1 ? "" : "s"} against ${matches[0].opponent_name} on ${when}, so there's no game ${parsed.game}.` };
  }
  return { gameId: matches[parsed.game - 1].id };
}

// ---------- Download cuts ----------

/** Where a download cut is stored. exports/ objects are deleted by the bucket after 30 days. */
export function exportPath(teamId, gameId, exportId) {
  return `exports/${teamId}/${gameId}/${exportId}.mp4`;
}

const secs = (ms) => (ms / 1000).toFixed(3);

/**
 * ffmpeg arguments for a download cut. Without overlays the video is copied
 * as-is (fast; starts at the keyframe before startMs). With overlays each
 * scoreboard image is laid over the frame for its stretch of the cut, which
 * means re-encoding.
 *
 * overlays: [{ file, fromMs, toMs }], times from the start of the cut.
 */
export function exportArgs({ input, output, startMs, endMs, overlays = [], reencode = false }) {
  const head = ["-hide_banner", "-nostdin", "-y", "-ss", secs(startMs), "-i", input];
  const duration = ["-t", secs(endMs - startMs)];
  const tail = ["-movflags", "+faststart", "-progress", "pipe:1", "-nostats", output];
  const audio = ["-map", "0:a:0?", "-c:a", "aac", "-b:a", "160k"];
  const x264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"];

  if (overlays.length === 0) {
    if (!reencode) {
      return [...head, ...duration, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-avoid_negative_ts", "make_zero", ...tail];
    }
    return [...head, ...duration, "-map", "0:v:0", ...x264, ...audio, ...tail];
  }

  const inputs = overlays.flatMap((o) => ["-i", o.file]);
  const total = endMs - startMs;
  let prev = "[0:v]";
  const steps = overlays.map((o, i) => {
    const out = i === overlays.length - 1 ? "[v]" : `[v${i}]`;
    const whole = o.fromMs <= 0 && o.toMs >= total;
    const enable = whole ? "" : `:enable='gte(t,${secs(o.fromMs)})*lt(t,${secs(o.toMs)})'`;
    const step = `${prev}[${i + 1}:v]overlay=0:0${enable}${out}`;
    prev = out;
    return step;
  });
  return [...head, ...inputs, ...duration, "-filter_complex", steps.join(";"), "-map", "[v]", ...x264, ...audio, ...tail];
}

/**
 * The scoreboard as a satori element tree, laid out like the stream overlay
 * (src/components/overlay/ScorebugBar.tsx): everything is in em, and the em is
 * 1.15% of the frame width, so a cut looks like the live stream.
 */
export function scorebugTree(bug, { width, height, scale = 1, position = "bottom-left" }) {
  const em = width * 0.0115 * scale;
  const px = (n) => Math.round(n * em * 100) / 100;
  const el = (style, children = []) => ({ type: "div", props: { style: { display: "flex", ...style }, children } });
  const text = (value, style) => ({ type: "div", props: { style: { display: "flex", ...style }, children: String(value) } });

  const placement =
    position === "top-left"
      ? { top: px(3), left: px(3) }
      : position === "top-center"
        ? { top: px(3), left: 0, right: 0, justifyContent: "center" }
        : position === "bottom-center"
          ? { bottom: px(3), left: 0, right: 0, justifyContent: "center" }
          : { bottom: px(3), left: px(3) };

  const divider = el({ width: Math.max(1, px(0.06)), backgroundColor: "rgba(255,255,255,0.2)" });
  const team = (name, score, hasBall, accent) =>
    el({ alignItems: "center", padding: `${px(0.5)}px ${px(1.1)}px` }, [
      el({ width: px(0.18), alignSelf: "stretch", borderRadius: px(0.1), backgroundColor: accent, marginRight: px(0.7) }),
      el({ width: px(0.5), height: px(0.5), borderRadius: px(0.25), backgroundColor: "#fbbf24", opacity: hasBall ? 1 : 0, marginRight: px(0.7) }),
      text(String(name).toUpperCase(), {
        fontSize: px(1.1), fontWeight: 700, letterSpacing: px(0.04), maxWidth: px(9 * 1.1),
        overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis",
      }),
      text(score, { fontSize: px(1.9), fontWeight: 700, lineHeight: 1, marginLeft: px(0.9) }),
    ]);

  const bar = el(
    {
      alignItems: "stretch",
      borderRadius: px(0.45),
      backgroundColor: "rgba(0,0,0,0.8)",
      color: "white",
      fontFamily: "Scorebug",
      overflow: "hidden",
    },
    [
      team(bug.teamName, bug.teamScore, bug.possession === "team", "#22c55e"),
      divider,
      team(bug.opponentName, bug.opponentScore, bug.possession === "opponent", "#3b82f6"),
      divider,
      el({ flexDirection: "column", justifyContent: "center", padding: `${px(0.5)}px ${px(1.1)}px` }, [
        text(bug.primaryLabel, {
          fontSize: px(1.5), fontWeight: 700, lineHeight: 1,
          ...(bug.final ? { color: "#fbbf24", letterSpacing: px(0.09) } : {}),
        }),
        text(bug.periodLabel + (bug.fieldLabel ? ` · ${bug.fieldLabel}` : ""), {
          marginTop: px(0.35), fontSize: px(0.75), fontWeight: 700, lineHeight: 1,
          letterSpacing: px(0.06), color: "rgba(255,255,255,0.65)", whiteSpace: "nowrap",
        }),
      ]),
    ],
  );

  return el({ width, height, position: "relative" }, [el({ position: "absolute", ...placement }, [bar])]);
}

/** Overlay segments from the database, checked before they reach ffmpeg. */
export function validSegments(segments, totalMs) {
  if (!Array.isArray(segments)) return [];
  return segments
    .filter((s) => s && Number.isFinite(s.fromMs) && Number.isFinite(s.toMs) && s.toMs > s.fromMs && s.bug)
    .map((s) => ({ fromMs: Math.max(0, s.fromMs), toMs: Math.min(totalMs, s.toMs), bug: s.bug }))
    .filter((s) => s.toMs > s.fromMs)
    .slice(0, 60);
}
