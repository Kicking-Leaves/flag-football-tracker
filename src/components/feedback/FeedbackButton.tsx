"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { FEEDBACK_KINDS, MAX_SCREENSHOT_BYTES, sendFeedback, type FeedbackKind } from "@/lib/feedback";

/**
 * "Feedback" button and form: a bug, idea or question, an optional
 * screenshot, and the page and device it came from (added automatically).
 */
export default function FeedbackButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<FeedbackKind>("bug");
  const [message, setMessage] = useState("");
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  function close() {
    setOpen(false);
    setError(null);
    if (sent) {
      setSent(false);
      setMessage("");
      setScreenshot(null);
      setKind("bug");
    }
  }

  async function submit() {
    if (!message.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Sign in again to send feedback.");
      // Read at send time, so it's the page they're on now.
      const { pathname, search } = window.location;
      const play = new URLSearchParams(search).get("play");
      await sendFeedback(supabase, user.id, {
        kind,
        message,
        page: pathname + search,
        context: {
          userAgent: navigator.userAgent,
          viewport: `${window.innerWidth}×${window.innerHeight}`,
          screen: `${window.screen.width}×${window.screen.height}`,
          version: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
          play: play ?? undefined,
          installed: window.matchMedia("(display-mode: standalone)").matches,
        },
        screenshot,
      });
      setSent(true);
    } catch (err) {
      setError((err as { message?: string })?.message ?? "Couldn't send that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          className ??
          "shrink-0 rounded-md border border-gray-300 px-2 py-0.5 font-bold text-gray-700 hover:bg-gray-100"
        }
      >
        Feedback
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
          onClick={(e) => e.target === e.currentTarget && close()}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="feedback-title"
            className="w-full max-w-md rounded-t-2xl bg-white p-5 text-left text-gray-900 shadow-2xl sm:rounded-2xl"
          >
            {sent ? (
              <div className="space-y-4 text-center">
                <p className="text-4xl">🙌</p>
                <h2 id="feedback-title" className="text-xl font-bold">
                  Thanks! It&apos;s on its way.
                </h2>
                <p className="text-sm text-gray-600">The RouteRunnr admins read every one.</p>
                <button
                  type="button"
                  onClick={close}
                  className="w-full rounded-xl bg-blue-600 py-3 font-bold text-white"
                >
                  Done
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 id="feedback-title" className="text-xl font-bold">
                    Send feedback
                  </h2>
                  <button type="button" onClick={close} aria-label="Close" className="px-2 text-2xl text-gray-400">
                    ×
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {FEEDBACK_KINDS.map((k) => (
                    <button
                      key={k.value}
                      type="button"
                      onClick={() => setKind(k.value)}
                      className={`rounded-xl px-2 py-2 text-sm font-bold ${
                        kind === k.value ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-700"
                      }`}
                    >
                      <span className="block text-lg">{k.emoji}</span>
                      {k.label}
                    </button>
                  ))}
                </div>

                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  maxLength={4000}
                  rows={5}
                  autoFocus
                  placeholder={
                    kind === "bug"
                      ? "What happened, and what did you expect?"
                      : kind === "idea"
                        ? "What would make RouteRunnr better?"
                        : "What would you like to know?"
                  }
                  className="w-full rounded-xl border-2 border-gray-300 p-3"
                />

                <label className="block text-sm">
                  <span className="font-semibold text-gray-700">Screenshot (optional)</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      if (f && f.size > MAX_SCREENSHOT_BYTES) {
                        setError("That screenshot is over 10 MB.");
                        e.target.value = "";
                        return;
                      }
                      setError(null);
                      setScreenshot(f);
                    }}
                    className="mt-1 block w-full text-sm"
                  />
                </label>

                <p className="text-xs text-gray-500">
                  We&apos;ll include this page and your device so we can see what you saw.
                </p>

                {error && <p className="text-sm text-red-600">{error}</p>}

                <button
                  type="button"
                  onClick={submit}
                  disabled={busy || !message.trim()}
                  className="w-full rounded-xl bg-blue-600 py-3 font-bold text-white disabled:opacity-50"
                >
                  {busy ? "Sending…" : "Send"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
