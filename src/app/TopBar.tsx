"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import FeedbackButton from "@/components/feedback/FeedbackButton";

/**
 * The bar at the top of every signed-in page: who you're signed in as, Site
 * admin (site admins, with what's waiting), Feedback and Sign out.
 *
 * Hidden on sign-in pages, invite links, the stream overlay, and the live
 * game screen (scorers need the room and shouldn't sign out by accident
 * mid-game).
 */
export default function TopBar() {
  const pathname = usePathname();
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [admin, setAdmin] = useState<{ pending: number; feedback: number } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    void supabase.auth.getSession().then(({ data }) => setEmail(data.session?.user.email ?? null));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setEmail(session?.user.email ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  // Site admins: what's waiting, refreshed as they move around.
  useEffect(() => {
    if (!email) return;
    let cancelled = false;
    const supabase = createClient();
    void (async () => {
      const { data: isAdmin } = await supabase.rpc("rr_is_site_admin");
      if (!isAdmin) {
        if (!cancelled) setAdmin(null);
        return;
      }
      const [pending, feedback] = await Promise.all([
        supabase.from("rr_accounts").select("user_id", { count: "exact", head: true }).eq("status", "pending"),
        supabase.from("rr_feedback").select("id", { count: "exact", head: true }).eq("status", "new"),
      ]);
      if (!cancelled) setAdmin({ pending: pending.count ?? 0, feedback: feedback.count ?? 0 });
    })();
    return () => {
      cancelled = true;
    };
  }, [email, pathname]);

  if (!email || hiddenOn(pathname)) return null;

  async function signOut() {
    setBusy(true);
    await createClient().auth.signOut();
    router.push("/auth/login");
    router.refresh();
  }

  const layout = layoutFor(pathname);
  // Film review is a dark page.
  const dark = /^\/teams\/[^/]+\/games\/[^/]+\/film\/watch\/?$/.test(pathname);
  const chip = `shrink-0 rounded-md border px-2 py-0.5 font-bold sm:rounded-lg sm:px-3 sm:py-1.5 ${
    dark
      ? "border-gray-700 bg-gray-900 text-gray-200 hover:bg-gray-800"
      : "border-gray-300 bg-white/70 text-gray-700 hover:bg-white"
  }`;
  return (
    // Lined up with the page's content column (pages differ in width and padding).
    // Sits on the body's background, the same one the pages use (the stream
    // overlay forces its own background transparent).
    <div className={`w-full pt-3 sm:pt-4 ${layout.outer} ${dark ? "bg-gray-950" : ""}`}>
      <div
        className={`mx-auto flex ${layout.width} ${layout.inner} items-center justify-end gap-2 text-xs sm:gap-3 sm:text-sm ${dark ? "text-gray-400" : "text-gray-500"}`}
      >
        <span className="min-w-0 truncate">{email}</span>
        {admin && (
          <Link href={admin.pending ? "/admin?status=pending" : "/admin"} className={chip}>
            Site admin
            {admin.pending > 0 && (
              <span className="ml-1 rounded-full bg-amber-500 px-1.5 text-white" title={`${admin.pending} pending`}>
                {admin.pending}
              </span>
            )}
          </Link>
        )}
        <FeedbackButton className={chip} />
        {admin && admin.feedback > 0 && (
          <Link
            href="/admin/feedback"
            className="shrink-0 rounded-full bg-blue-600 px-2 py-0.5 font-bold text-white sm:px-3 sm:py-1"
            title={`${admin.feedback} new in the feedback inbox`}
          >
            {admin.feedback} new
          </Link>
        )}
        <button type="button" onClick={signOut} disabled={busy} className={`${chip} disabled:opacity-50`}>
          {busy ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </div>
  );
}

function hiddenOn(pathname: string): boolean {
  if (/^\/(auth|invite|overlay)(\/|$)/.test(pathname)) return true;
  // The live game screen: /teams/<id>/games/<gid> (its sub-pages keep the bar).
  if (/^\/teams\/[^/]+\/games\/(?!new$)[^/]+\/?$/.test(pathname)) return true;
  return false;
}

/**
 * Mirrors each page's content box (its max-w-* container and where its
 * padding sits) so the bar's right edge lines up with the cards below.
 */
function layoutFor(pathname: string): { outer: string; width: string; inner: string } {
  // Padding on <main>, outside the container.
  const outside = (width: string) => ({ outer: "px-6", width, inner: "" });
  // Padding inside the container.
  const inside = (width: string, inner = "px-6") => ({ outer: "", width, inner });

  if (pathname === "/teams/new") return outside("max-w-md");
  if (/^\/teams\/[^/]+\/(roster|games\/new)\/?$/.test(pathname)) return outside("max-w-2xl");
  if (/^\/teams\/[^/]+\/members\/?$/.test(pathname)) return inside("max-w-2xl");
  if (/^\/teams\/[^/]+\/games\/[^/]+\/film\/watch\/?$/.test(pathname)) return inside("max-w-6xl", "px-3 sm:px-6");
  if (/^\/teams\/[^/]+\/games\/[^/]+\/plays\/?$/.test(pathname)) return inside("max-w-2xl", "px-4");
  if (/^\/teams\/[^/]+\/games\/[^/]+\/history\/?$/.test(pathname)) return inside("max-w-3xl", "px-4 sm:px-6");
  if (/^\/teams\/[^/]+\/games\/[^/]+\/(stats|film)\/?$/.test(pathname)) return inside("max-w-3xl");
  if (/^\/teams\/[^/]+\/players\/[^/]+\/?$/.test(pathname)) return inside("max-w-3xl");
  if (/^\/teams\/[^/]+\/seasons\/[^/]+\/stats\/?$/.test(pathname)) return inside("max-w-3xl");
  if (pathname === "/admin") return inside("max-w-5xl", "px-4 sm:px-6");
  if (pathname === "/admin/service") return inside("max-w-6xl", "px-4 sm:px-6");
  if (pathname.startsWith("/admin/")) return inside("max-w-4xl", "px-4 sm:px-6");
  // Home, team and season pages.
  return inside("max-w-4xl");
}
