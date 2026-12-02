"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  describeDevice,
  FEEDBACK_KINDS,
  FEEDBACK_STATUS_LABELS,
  updateFeedback,
  type Feedback,
  type FeedbackStatus,
} from "@/lib/feedback";

export interface FeedbackView extends Feedback {
  senderName: string | null;
  senderEmail: string | null;
  teamName: string | null;
  screenshotUrl: string | null;
}

const STATUSES = Object.keys(FEEDBACK_STATUS_LABELS) as FeedbackStatus[];

const STATUS_STYLES: Record<FeedbackStatus, string> = {
  new: "bg-yellow-100 text-yellow-800",
  planned: "bg-blue-100 text-blue-800",
  done: "bg-green-100 text-green-800",
  wont_do: "bg-gray-200 text-gray-700",
};

function fmt(ts: string): string {
  return new Date(ts).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export default function FeedbackAdmin({ items }: { items: FeedbackView[] }) {
  const [status, setStatus] = useState<FeedbackStatus | "all">(items.some((f) => f.status === "new") ? "new" : "all");
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    for (const f of items) c[f.status] = (c[f.status] ?? 0) + 1;
    return c;
  }, [items]);
  const shown = status === "all" ? items : items.filter((f) => f.status === status);

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {([...STATUSES, "all"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatus(s)}
            className={`rounded-full px-4 py-1.5 text-sm font-bold ${
              status === s ? "bg-gray-900 text-white" : "bg-white text-gray-700 ring-1 ring-gray-200"
            }`}
          >
            {s === "all" ? "All" : FEEDBACK_STATUS_LABELS[s]} ({counts[s] ?? 0})
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-2xl bg-white p-8 text-center text-gray-500 shadow-sm">Nothing here.</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((f) => (
            <FeedbackCard key={f.id} item={f} />
          ))}
        </ul>
      )}
    </div>
  );
}

function FeedbackCard({ item: f }: { item: FeedbackView }) {
  const router = useRouter();
  const [note, setNote] = useState(f.admin_note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kind = FEEDBACK_KINDS.find((k) => k.value === f.kind);

  async function save(patch: { status?: FeedbackStatus; admin_note?: string | null }) {
    setBusy(true);
    setError(null);
    try {
      await updateFeedback(createClient(), f.id, patch);
      router.refresh();
    } catch (err) {
      setError((err as { message?: string })?.message ?? "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-bold text-gray-900">
            {kind?.emoji} {kind?.label ?? f.kind}
            <span className="ml-2 font-normal text-gray-500">
              from {f.senderName || f.senderEmail || "someone"}
              {f.senderName && f.senderEmail ? ` (${f.senderEmail})` : ""}
            </span>
          </p>
          <p className="text-xs text-gray-500">
            {fmt(f.created_at)}
            {f.teamName ? ` · ${f.teamName}` : ""}
          </p>
        </div>
        <select
          value={f.status}
          disabled={busy}
          onChange={(e) => save({ status: e.target.value as FeedbackStatus })}
          aria-label="Status"
          className={`rounded-full px-3 py-1 text-xs font-bold ${STATUS_STYLES[f.status]}`}
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {FEEDBACK_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </div>

      <p className="whitespace-pre-wrap text-gray-800">{f.message}</p>

      {f.screenshotUrl && (
        <a href={f.screenshotUrl} target="_blank" rel="noreferrer" className="block w-fit">
          {/* eslint-disable-next-line @next/next/no-img-element -- private signed link */}
          <img src={f.screenshotUrl} alt="Screenshot" className="max-h-64 rounded-lg ring-1 ring-gray-200" />
        </a>
      )}

      <dl className="grid gap-x-4 gap-y-1 text-xs text-gray-600 sm:grid-cols-2">
        {f.page && (
          <div className="sm:col-span-2">
            <dt className="inline font-semibold">Page: </dt>
            <dd className="inline">
              <a href={f.page} className="break-all text-blue-600 underline">
                {f.page}
              </a>
            </dd>
          </div>
        )}
        <div>
          <dt className="inline font-semibold">Device: </dt>
          <dd className="inline" title={f.context.userAgent}>
            {describeDevice(f.context.userAgent)}
            {f.context.installed ? " (home screen app)" : ""}
          </dd>
        </div>
        <div>
          <dt className="inline font-semibold">Screen: </dt>
          <dd className="inline">{f.context.viewport ?? "?"}</dd>
        </div>
        {f.context.version && (
          <div>
            <dt className="inline font-semibold">Version: </dt>
            <dd className="inline font-mono">{f.context.version}</dd>
          </div>
        )}
      </dl>

      <div className="flex flex-wrap items-start gap-2">
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
          rows={1}
          placeholder="Note (only admins see this)"
          className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
        {note !== (f.admin_note ?? "") && (
          <button
            type="button"
            disabled={busy}
            onClick={() => save({ admin_note: note.trim() || null })}
            className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            Save note
          </button>
        )}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </li>
  );
}
