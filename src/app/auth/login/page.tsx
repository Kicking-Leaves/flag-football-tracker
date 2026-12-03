"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { track } from "@/lib/activity";
import { safeNextPath } from "@/lib/permissions";
import PasswordInput from "@/components/auth/PasswordInput";

const noopSubscribe = () => () => {};

/**
 * Where to go after signing in, from ?next= (same-site paths only). Read from
 * window.location so the page needn't suspend on useSearchParams; "/" during
 * server render.
 */
function useNextPath(): string {
  return useSyncExternalStore(
    noopSubscribe,
    () => safeNextPath(new URLSearchParams(window.location.search).get("next")),
    () => "/",
  );
}

function withNext(path: string, next: string): string {
  return next === "/" ? path : `${path}?next=${encodeURIComponent(next)}`;
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const next = useNextPath();

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const supabase = createClient();
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    await track("login", { path: "/auth/login", detail: { method: "password" } });
    router.push(next);
    router.refresh();
  }

  async function handleGoogleLogin() {
    setError(null);
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}${withNext("/auth/callback", next)}`,
      },
    });
    if (error) setError(error.message);
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-6">
        <div>
          <h1 className="text-2xl font-semibold">Sign in to RouteRunnr</h1>
          <p className="mt-1 text-sm text-gray-500">
            Flag football game tracking for coaches.
          </p>
        </div>

        <form onSubmit={handleEmailLogin} className="space-y-3">
          <input
            type="email"
            required
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
          />
          <PasswordInput
            required
            autoComplete="current-password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded bg-black px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {loading ? "Signing in…" : "Sign in"}
          </button>
          <p className="text-right text-sm">
            <Link href="/auth/forgot-password" className="text-gray-500 underline">
              Forgot password?
            </Link>
          </p>
        </form>

        <div className="relative">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-gray-200" />
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-white px-2 text-gray-500">or</span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleGoogleLogin}
          className="w-full rounded border border-gray-300 px-3 py-2 text-sm font-medium"
        >
          Continue with Google
        </button>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <p className="text-center text-sm text-gray-500">
          No account?{" "}
          <Link href={withNext("/auth/register", next)} className="underline">
            Request access
          </Link>
        </p>
      </div>
    </main>
  );
}
