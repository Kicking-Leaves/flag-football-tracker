import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAdminTeams, isSiteAdmin } from "@/lib/admin";
import { FEEDBACK_BUCKET, getAllFeedback, getFeedbackSenders } from "@/lib/feedback";
import FeedbackAdmin, { type FeedbackView } from "./FeedbackAdmin";

export const dynamic = "force-dynamic";

export default async function FeedbackPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login?next=/admin/feedback");
  if (!(await isSiteAdmin(supabase))) notFound();

  const [items, senders, teams] = await Promise.all([
    getAllFeedback(supabase),
    getFeedbackSenders(supabase),
    getAdminTeams(supabase),
  ]);
  const teamNames = new Map(teams.map((t) => [t.id, t.name]));

  // Private screenshot links, good for an hour.
  const paths = items.map((f) => f.screenshot_path).filter((p): p is string => Boolean(p));
  const shots = new Map<string, string>();
  if (paths.length) {
    const { data } = await supabase.storage.from(FEEDBACK_BUCKET).createSignedUrls(paths, 3600);
    for (const s of data ?? []) if (s.path && s.signedUrl) shots.set(s.path, s.signedUrl);
  }

  const views: FeedbackView[] = items.map((f) => ({
    ...f,
    senderName: senders.get(f.user_id)?.name ?? null,
    senderEmail: senders.get(f.user_id)?.email ?? null,
    teamName: f.team_id ? (teamNames.get(f.team_id) ?? null) : null,
    screenshotUrl: f.screenshot_path ? (shots.get(f.screenshot_path) ?? null) : null,
  }));

  return (
    <main className="min-h-screen bg-gray-50">
      <div className="mx-auto max-w-4xl p-4 sm:p-6">
        <Link href="/admin" className="text-sm text-blue-600 underline">
          ← Site admin
        </Link>
        <h1 className="mt-2 text-3xl font-bold text-gray-900">Feedback</h1>
        <p className="mb-6 text-sm text-gray-600">
          Bugs, ideas and questions from RouteRunnr users. New items are emailed to site admins once a day at 9am.
        </p>
        <FeedbackAdmin items={views} />
      </div>
    </main>
  );
}
