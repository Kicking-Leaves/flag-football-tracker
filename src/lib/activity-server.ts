// Server-side events for the service dashboard (rr_events).

import { createClient as createAnonClient, type SupabaseClient } from "@supabase/supabase-js";
import { normalizeRoute, routeIds } from "@/lib/activity";

/** Records an event as the signed-in person (RLS: their own). Never throws. */
export async function trackServer(
  supabase: SupabaseClient,
  kind: "login" | "clip_request" | "film_download",
  opts: { path: string; teamId?: string | null; gameId?: string | null; detail?: Record<string, unknown> },
): Promise<void> {
  try {
    const ids = routeIds(opts.path);
    await supabase.from("rr_events").insert({
      kind,
      route: normalizeRoute(opts.path).slice(0, 200),
      team_id: opts.teamId ?? ids.teamId,
      game_id: opts.gameId ?? ids.gameId,
      detail: opts.detail ?? {},
    });
  } catch {
    // Logging must never get in anyone's way.
  }
}

/**
 * Records a server error with the service log key (works with nobody signed
 * in). Skipped without SERVICE_LOG_KEY, e.g. in local development. Never throws.
 */
export async function logServerError(
  error: unknown,
  opts: { path: string; where: string; userId?: string | null },
): Promise<void> {
  const key = process.env.SERVICE_LOG_KEY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!key || !url || !anon) return;
  try {
    const err = error as { message?: unknown; stack?: unknown; digest?: unknown; code?: unknown } | null;
    const supabase = createAnonClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
    await supabase.rpc("rr_log_server_event", {
      p_key: key,
      p_kind: "server_error",
      p_route: normalizeRoute(opts.path),
      p_detail: {
        message: String(err?.message ?? error ?? "").slice(0, 500),
        where: opts.where.slice(0, 200),
        code: typeof err?.code === "string" ? err.code : undefined,
        digest: typeof err?.digest === "string" ? err.digest : undefined,
        stack: typeof err?.stack === "string" ? err.stack.slice(0, 1500) : undefined,
        version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
      },
      p_user: opts.userId ?? null,
    });
  } catch {
    // Nowhere left to report it.
  }
}
