// Usage and error events for the service dashboard (rr_events). The pure
// helpers are shared with the server and the dashboard; track() and
// trackError() run in the browser.

import { createClient } from "@/lib/supabase/client";

export type EventKind = "page_view" | "login" | "film_play" | "clip_request" | "film_download" | "client_error";
export type Device = "phone" | "tablet" | "desktop";

const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A path with its ids replaced, so visits group by page: /teams/:id/games/:id/stats. */
export function normalizeRoute(pathname: string): string {
  const path = pathname.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  return path
    .split("/")
    .map((s) => (UUID_SEGMENT.test(s) ? ":id" : s))
    .join("/");
}

/** The team and game a path is about. */
export function routeIds(pathname: string): { teamId: string | null; gameId: string | null } {
  const parts = pathname.split(/[?#]/)[0].split("/");
  const after = (name: string) => {
    const i = parts.indexOf(name);
    const id = i === -1 ? undefined : parts[i + 1];
    return id && UUID_SEGMENT.test(id) ? id : null;
  };
  return { teamId: after("teams"), gameId: after("games") };
}

/** Which part of the app a normalized route belongs to. */
export function routeFeature(route: string): string {
  const FEATURES: [RegExp, string][] = [
    [/^\/$/, "Home"],
    [/^\/teams\/new$/, "New team"],
    [/^\/teams\/:id$/, "Team page"],
    [/^\/teams\/:id\/seasons\/:id$/, "Season page"],
    [/^\/teams\/:id\/seasons\/:id\/stats$/, "Season stats"],
    [/^\/teams\/:id\/roster$/, "Roster"],
    [/^\/teams\/:id\/members$/, "Members"],
    [/^\/teams\/:id\/players\/:id$/, "Player page"],
    [/^\/teams\/:id\/games\/new$/, "New game"],
    [/^\/teams\/:id\/games\/:id$/, "Live scoring"],
    [/^\/teams\/:id\/games\/:id\/stats$/, "Game stats"],
    [/^\/teams\/:id\/games\/:id\/plays$/, "Play-by-play"],
    [/^\/teams\/:id\/games\/:id\/history$/, "Game history"],
    [/^\/teams\/:id\/games\/:id\/film$/, "Film setup"],
    [/^\/teams\/:id\/games\/:id\/film\/watch$/, "Film review"],
    [/^\/admin\/service$/, "Service dashboard"],
    [/^\/admin(\/|$)/, "Site admin"],
    [/^\/invite\//, "Invite link"],
    [/^\/auth\//, "Sign-in pages"],
  ];
  return FEATURES.find(([re]) => re.test(route))?.[1] ?? "Other";
}

/** Phone, tablet or desktop, from the user agent and screen. */
export function deviceKind(ua: string, screenMin: number, touchPoints: number): Device {
  if (/iPad|Tablet/i.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return "tablet";
  if (/Android/.test(ua) && !/Mobile/.test(ua)) return "tablet";
  if (/iPhone|iPod|Mobile|Android/i.test(ua) || screenMin < 500) return "phone";
  return "desktop";
}

/** Whether a browser error is noise not worth logging. */
export function ignorableError(message: string): boolean {
  return (
    !message ||
    message === "Script error." ||
    /ResizeObserver loop/i.test(message) ||
    /AbortError|The operation was aborted|Load failed|NetworkError|Failed to fetch/i.test(message) ||
    /NEXT_REDIRECT|NEXT_NOT_FOUND/.test(message)
  );
}

// ----- Browser -----

const SESSION_KEY = "rr-session";
const IDLE_MS = 30 * 60 * 1000;
let errorsSent = 0;

/** This tab's session id; a new one after 30 minutes idle. */
function sessionId(): string | null {
  try {
    const now = Date.now();
    const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null") as { id: string; at: number } | null;
    const id = saved && now - saved.at < IDLE_MS ? saved.id : crypto.randomUUID().slice(0, 18);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ id, at: now }));
    return id;
  } catch {
    return null;
  }
}

/** Records an event for the signed-in person. Never throws; a failed log is dropped. */
export async function track(
  kind: EventKind,
  opts: { path?: string; teamId?: string | null; gameId?: string | null; detail?: Record<string, unknown> } = {},
): Promise<void> {
  try {
    const supabase = createClient();
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    const path = opts.path ?? window.location.pathname;
    const ids = routeIds(path);
    await supabase.from("rr_events").insert({
      kind,
      route: normalizeRoute(path).slice(0, 200),
      team_id: opts.teamId ?? ids.teamId,
      game_id: opts.gameId ?? ids.gameId,
      session_id: sessionId(),
      device: deviceKind(
        navigator.userAgent,
        Math.min(window.screen.width, window.screen.height),
        navigator.maxTouchPoints ?? 0,
      ),
      detail: opts.detail ?? {},
    });
  } catch {
    // Logging must never get in anyone's way.
  }
}

/** Records a browser error (at most 10 per page load). */
export function trackError(error: unknown, where: string): void {
  const err = error as { message?: unknown; stack?: unknown; digest?: unknown } | null;
  const message = String(err?.message ?? error ?? "").slice(0, 500);
  if (ignorableError(message) || errorsSent >= 10) return;
  errorsSent++;
  void track("client_error", {
    detail: {
      message,
      where,
      stack: typeof err?.stack === "string" ? err.stack.slice(0, 1500) : undefined,
      digest: typeof err?.digest === "string" ? err.digest : undefined,
      version: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
      userAgent: navigator.userAgent.slice(0, 300),
    },
  });
}
