import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { escapeHtml, sendEmail } from "@/lib/email";
import { FEEDBACK_KINDS } from "@/lib/feedback";

/**
 * POST (Authorization: Bearer <FEEDBACK_DIGEST_KEY>) → emails the site admins
 * the feedback that came in since the last digest, if any. Cloud Scheduler
 * calls it at 9am Pacific (feedback-digest job in GCP project routerunnr).
 *
 * The database checks the same key (rr_feedback_take_digest), so the key is
 * what authorizes reading everyone's feedback here; no service role needed.
 */
export async function POST(request: Request) {
  const key = process.env.FEEDBACK_DIGEST_KEY;
  if (!key) return Response.json({ error: "Digest isn't set up." }, { status: 503 });
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return Response.json({ error: "Not allowed." }, { status: 401 });
  }

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.rpc("rr_feedback_take_digest", { p_key: key });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const rows = (data ?? []) as DigestRow[];
  if (rows.length === 0) return Response.json({ sent: false, count: 0 });

  const origin = new URL(request.url).origin;
  const link = `${origin}/admin/feedback`;
  const count = rows.length;
  const label = (k: string) => FEEDBACK_KINDS.find((x) => x.value === k);
  const who = (r: DigestRow) => r.sender_name || r.sender_email || "Someone";

  const text = [
    `${count} new RouteRunnr feedback ${count === 1 ? "item" : "items"}:`,
    "",
    ...rows.flatMap((r) => [
      `${label(r.kind)?.emoji ?? ""} ${label(r.kind)?.label ?? r.kind} from ${who(r)}${r.team_name ? ` (${r.team_name})` : ""}`,
      r.message,
      r.page ? `Page: ${origin}${r.page}` : "",
      r.has_screenshot ? "Has a screenshot." : "",
      "",
    ]),
    `Triage them: ${link}`,
  ]
    .filter((l, i, all) => l !== "" || all[i - 1] !== "")
    .join("\n");

  const html = `<p><strong>${count} new RouteRunnr feedback ${count === 1 ? "item" : "items"}</strong></p>${rows
    .map(
      (r) =>
        `<div style="margin:0 0 16px;padding:12px;border:1px solid #e5e7eb;border-radius:8px">` +
        `<p style="margin:0 0 6px"><strong>${label(r.kind)?.emoji ?? ""} ${escapeHtml(label(r.kind)?.label ?? r.kind)}</strong> from ${escapeHtml(who(r))}` +
        `${r.team_name ? ` · ${escapeHtml(r.team_name)}` : ""}</p>` +
        `<p style="margin:0 0 6px;white-space:pre-wrap">${escapeHtml(r.message)}</p>` +
        `<p style="margin:0;color:#6b7280;font-size:12px">${r.page ? `<a href="${escapeHtml(origin + r.page)}">${escapeHtml(r.page)}</a>` : ""}` +
        `${r.has_screenshot ? " · has a screenshot" : ""}</p></div>`,
    )
    .join("")}<p><a href="${escapeHtml(link)}">Open Feedback in RouteRunnr</a></p>`;

  const sent = await sendEmail({
    to: rows[0].recipients ?? [],
    subject: `RouteRunnr feedback: ${count} new`,
    text,
    html,
  });
  return Response.json({ sent, count });
}

interface DigestRow {
  recipients: string[] | null;
  id: string;
  kind: string;
  message: string;
  page: string | null;
  sender_name: string | null;
  sender_email: string | null;
  team_name: string | null;
  has_screenshot: boolean;
  created_at: string;
}
