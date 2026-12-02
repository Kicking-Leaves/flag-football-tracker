"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import FeedbackButton from "@/components/feedback/FeedbackButton";

/**
 * A slim "signed in as … · Feedback · Sign out" bar at the top of signed-in pages, so
 * switching accounts doesn't mean going back home first.
 *
 * Hidden on the home page (it has its own Sign out), sign-in pages, invite
 * links, the stream overlay, and the live game screen (scorers need the room
 * and shouldn't sign out by accident mid-game).
 */
export default function SignOutBar() {
  const pathname = usePathname();
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    void supabase.auth.getSession().then(({ data }) => setEmail(data.session?.user.email ?? null));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setEmail(session?.user.email ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!email || hiddenOn(pathname)) return null;

  async function signOut() {
    setBusy(true);
    await createClient().auth.signOut();
    router.push("/auth/login");
    router.refresh();
  }

  return (
    <div className="flex items-center justify-end gap-3 bg-white/80 px-4 py-1.5 text-xs text-gray-500 shadow-sm">
      <span className="min-w-0 truncate">{email}</span>
      <FeedbackButton />
      <button
        type="button"
        onClick={signOut}
        disabled={busy}
        className="shrink-0 rounded-md border border-gray-300 px-2 py-0.5 font-bold text-gray-700 hover:bg-gray-100 disabled:opacity-50"
      >
        {busy ? "Signing out…" : "Sign out"}
      </button>
    </div>
  );
}

function hiddenOn(pathname: string): boolean {
  if (pathname === "/") return true;
  if (/^\/(auth|invite|overlay)(\/|$)/.test(pathname)) return true;
  // The live game screen: /teams/<id>/games/<gid> (its sub-pages keep the bar).
  if (/^\/teams\/[^/]+\/games\/(?!new$)[^/]+\/?$/.test(pathname)) return true;
  return false;
}
