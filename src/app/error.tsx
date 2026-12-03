"use client";

import { useEffect } from "react";
import Link from "next/link";
import { trackError } from "@/lib/activity";

/** Something broke while showing a page: say so, offer a retry, and log it. */
export default function PageError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
    // Errors with a digest came from the server, which logged them already.
    if (!error.digest) trackError(error, "error boundary");
  }, [error]);

  return (
    <main className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="max-w-sm space-y-4 text-center">
        <p className="text-4xl">🏈</p>
        <h1 className="text-2xl font-bold text-gray-900">Something went wrong</h1>
        <p className="text-sm text-gray-600">
          We&apos;ve logged it. Try again, and if it keeps happening, send us feedback from the bar at the top.
        </p>
        <div className="flex justify-center gap-2">
          <button
            type="button"
            onClick={() => unstable_retry()}
            className="rounded-xl bg-blue-600 px-4 py-2 font-bold text-white"
          >
            Try again
          </button>
          <Link href="/" className="rounded-xl border border-gray-300 bg-white px-4 py-2 font-bold text-gray-700">
            Home
          </Link>
        </div>
      </div>
    </main>
  );
}
