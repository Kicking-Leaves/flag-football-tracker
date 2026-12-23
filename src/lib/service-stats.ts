// The service dashboard's numbers (rr_admin_service_stats, site admins only).

import type { SupabaseClient } from "@supabase/supabase-js";

export const SERVICE_PERIODS = [7, 30, 90] as const;

export interface DailyStats {
  day: string; // YYYY-MM-DD, Pacific
  dau: number;
  wau: number;
  mau: number;
  page_views: number;
  sessions: number;
  logins: number;
  film_plays: number;
  downloads: number;
  client_errors: number;
  server_errors: number;
  signups: number;
  stat_edits: number;
}

export interface PeriodCount {
  events: number;
  users: number;
  prev_events: number;
  prev_users: number;
}

export interface RouteStats {
  route: string;
  views: number;
  users: number;
  prev_views: number;
  prev_users: number;
  user_ids: string[];
  prev_user_ids: string[];
}

export interface TeamStats {
  id: string;
  name: string;
  members: number;
  fans: number;
  active_users: number;
  page_views: number;
  film_plays: number;
  last_active: string | null;
}

export interface UserStats {
  user_id: string;
  name: string | null;
  email: string;
  status: string;
  is_site_admin: boolean;
  last_sign_in_at: string | null;
  last_active: string | null;
  active_days: number;
  page_views: number;
  film_plays: number;
  downloads: number;
  teams: { team: string; role: string }[];
}

export interface ErrorGroup {
  kind: "client_error" | "server_error";
  message: string;
  count: number;
  users: number;
  last_seen: string;
  route: string | null;
}

export interface RecentError {
  at: string;
  kind: "client_error" | "server_error";
  route: string | null;
  email: string | null;
  message: string;
  source: string;
}

export interface ServiceStats {
  days: number;
  generated_at: string;
  tracking_since: string | null;
  last_event_at: string | null;
  daily: DailyStats[];
  actives: {
    dau: number;
    dau_yesterday: number;
    wau: number;
    wau_prev: number;
    mau: number;
    mau_prev: number;
    period_users: number;
    prev_period_users: number;
  };
  accounts: {
    approved: number;
    pending: number;
    suspended: number;
    new_in_period: number;
    new_prev_period: number;
    signed_in_30d: number;
    never_signed_in: number;
    unconfirmed: { email: string; created_at: string; sent_at: string | null }[];
  };
  sessions: { count: number; median_minutes: number | null; avg_views: number | null };
  kinds: Partial<Record<string, PeriodCount>>;
  routes: RouteStats[];
  devices: { device: "phone" | "tablet" | "desktop"; users: number; sessions: number }[];
  installed_users: number;
  work: {
    stat_edits: number;
    stat_edits_prev: number;
    scorers: number;
    games_created: number;
    games_created_prev: number;
    cameras_added: number;
    cuts_made: number;
    feedback: number;
    feedback_open: number;
  };
  teams: TeamStats[];
  users: UserStats[];
  health: {
    errors_24h: number;
    errors_7d: number;
    errors_prev_7d: number;
    top_errors: ErrorGroup[];
    recent_errors: RecentError[];
    exports: {
      total: number;
      ready: number;
      failed: number;
      running: number;
      stuck: number;
      p50_seconds: number | null;
      p90_seconds: number | null;
    };
    cameras: { total: number; ready: number; failed: number; running: number; stuck: number };
    failed_cameras: {
      /** Absent until the 20261209120000 migration is applied. */
      id?: string;
      game_id?: string;
      team_id?: string;
      status?: string;
      name: string;
      error: string | null;
      updated_at: string;
      team: string;
      opponent: string | null;
      game_date: string | null;
    }[];
    inboxes: { active: number; oldest_check: string | null; errors: { folder: string | null; error: string }[] };
    watches: { active: number; oldest_check: string | null; errors: number };
  };
}

export async function getServiceStats(supabase: SupabaseClient, days: number): Promise<ServiceStats> {
  const { data, error } = await supabase.rpc("rr_admin_service_stats", { p_days: days });
  if (error) throw error;
  return data as ServiceStats;
}

export type HealthLevel = "good" | "warning" | "critical";

/** How the film scanner is doing: it runs every 20 minutes. */
export function scannerHealth(oldestCheck: string | null, active: number, now: number): HealthLevel {
  if (active === 0) return "good";
  if (!oldestCheck) return "warning";
  const minutes = (now - Date.parse(oldestCheck)) / 60_000;
  return minutes > 120 ? "critical" : minutes > 45 ? "warning" : "good";
}

/** Errors in the last 24 hours. */
export function errorHealth(errors24h: number): HealthLevel {
  return errors24h >= 25 ? "critical" : errors24h >= 5 ? "warning" : "good";
}

/** Film processing: failed or stuck cameras and download cuts. */
export function filmHealth(h: ServiceStats["health"]): HealthLevel {
  const stuck = h.cameras.stuck + h.exports.stuck;
  const failRate = h.exports.total ? h.exports.failed / h.exports.total : 0;
  if (stuck > 0 || failRate > 0.25) return "critical";
  if (h.cameras.failed > 0 || h.exports.failed > 0) return "warning";
  return "good";
}

export function worstHealth(levels: HealthLevel[]): HealthLevel {
  return levels.includes("critical") ? "critical" : levels.includes("warning") ? "warning" : "good";
}

/** Percent change, or null when there's nothing to compare with. */
export function percentChange(now: number, before: number): number | null {
  if (!before) return null;
  return Math.round(((now - before) / before) * 100);
}
