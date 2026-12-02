// Feedback: bug reports, ideas and questions from anyone with an approved
// account. Stored in rr_feedback; screenshots in the private rr-feedback
// bucket under <user id>/.

import type { SupabaseClient } from "@supabase/supabase-js";

export type FeedbackKind = "bug" | "idea" | "question";
export type FeedbackStatus = "new" | "planned" | "done" | "wont_do";

export const FEEDBACK_KINDS: { value: FeedbackKind; label: string; emoji: string }[] = [
  { value: "bug", label: "Something's wrong", emoji: "🐞" },
  { value: "idea", label: "Idea", emoji: "💡" },
  { value: "question", label: "Question", emoji: "❓" },
];

export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: "New",
  planned: "Planned",
  done: "Done",
  wont_do: "Won't do",
};

export const FEEDBACK_BUCKET = "rr-feedback";
export const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024;

export interface FeedbackContext {
  userAgent?: string;
  viewport?: string;
  screen?: string;
  version?: string;
  play?: string;
  installed?: boolean;
}

export interface Feedback {
  id: string;
  user_id: string;
  kind: FeedbackKind;
  message: string;
  page: string | null;
  team_id: string | null;
  game_id: string | null;
  context: FeedbackContext;
  screenshot_path: string | null;
  status: FeedbackStatus;
  admin_note: string | null;
  created_at: string;
  updated_at: string;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** The team and game a page belongs to, from its path. */
export function idsFromPath(path: string): { teamId: string | null; gameId: string | null } {
  const team = new RegExp(`^/teams/(${UUID})(/|$)`, "i").exec(path);
  const game = new RegExp(`/games/(${UUID})(/|$)`, "i").exec(path);
  return { teamId: team?.[1] ?? null, gameId: game?.[1] ?? null };
}

/** Short device description for the admin list, e.g. "iPhone · Safari". */
export function describeDevice(ua: string | undefined): string {
  if (!ua) return "Unknown device";
  const device = /iPad/.test(ua)
    ? "iPad"
    : /iPhone/.test(ua)
      ? "iPhone"
      : /Android/.test(ua)
        ? "Android"
        : /Macintosh/.test(ua)
          ? "Mac"
          : /Windows/.test(ua)
            ? "Windows"
            : /CrOS/.test(ua)
              ? "Chromebook"
              : /Linux/.test(ua)
                ? "Linux"
                : "Other";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /CriOS|Chrome\//.test(ua)
      ? "Chrome"
      : /FxiOS|Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  return `${device} · ${browser}`;
}

export async function sendFeedback(
  supabase: SupabaseClient,
  userId: string,
  input: {
    kind: FeedbackKind;
    message: string;
    page: string;
    context: FeedbackContext;
    screenshot: File | null;
  },
): Promise<void> {
  let screenshotPath: string | null = null;
  if (input.screenshot) {
    if (input.screenshot.size > MAX_SCREENSHOT_BYTES) throw new Error("That screenshot is over 10 MB.");
    const ext = (input.screenshot.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5);
    screenshotPath = `${userId}/${crypto.randomUUID()}.${ext || "png"}`;
    const { error } = await supabase.storage
      .from(FEEDBACK_BUCKET)
      .upload(screenshotPath, input.screenshot, { contentType: input.screenshot.type || undefined });
    if (error) throw new Error(`Couldn't upload the screenshot: ${error.message}`);
  }
  const { teamId, gameId } = idsFromPath(input.page);
  const { error } = await supabase.from("rr_feedback").insert({
    kind: input.kind,
    message: input.message.trim().slice(0, 4000),
    page: input.page.slice(0, 500),
    team_id: teamId,
    game_id: gameId,
    context: input.context,
    screenshot_path: screenshotPath,
  });
  if (error) throw error;
}

export async function newFeedbackCount(supabase: SupabaseClient): Promise<number> {
  const { count } = await supabase
    .from("rr_feedback")
    .select("id", { count: "exact", head: true })
    .eq("status", "new");
  return count ?? 0;
}

export async function getAllFeedback(supabase: SupabaseClient): Promise<Feedback[]> {
  const { data, error } = await supabase
    .from("rr_feedback")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as Feedback[];
}

export async function getFeedbackSenders(
  supabase: SupabaseClient,
): Promise<Map<string, { name: string | null; email: string | null }>> {
  const { data, error } = await supabase.rpc("rr_admin_feedback_senders");
  if (error) throw error;
  return new Map(
    ((data ?? []) as { user_id: string; full_name: string | null; email: string | null }[]).map((r) => [
      r.user_id,
      { name: r.full_name, email: r.email },
    ]),
  );
}

export async function updateFeedback(
  supabase: SupabaseClient,
  id: string,
  patch: { status?: FeedbackStatus; admin_note?: string | null },
): Promise<void> {
  const { data, error } = await supabase.from("rr_feedback").update(patch).eq("id", id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("Only site admins can change feedback.");
}
