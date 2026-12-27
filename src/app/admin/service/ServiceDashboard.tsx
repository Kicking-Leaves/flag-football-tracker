"use client";

import { useState } from "react";
import Link from "next/link";
import { routeFeature } from "@/lib/activity";
import {
  errorHealth,
  filmHealth,
  percentChange,
  scannerHealth,
  SERVICE_PERIODS,
  worstHealth,
  type HealthLevel,
  type ServiceStats,
} from "@/lib/service-stats";
import { compact, LineChart, MiniBars, SegmentBar, SERIES_COLORS } from "./charts";

const STATUS: Record<HealthLevel, { color: string; icon: string; label: string }> = {
  good: { color: "#0ca30c", icon: "✓", label: "Healthy" },
  warning: { color: "#fab219", icon: "!", label: "Needs a look" },
  critical: { color: "#d03b3b", icon: "✕", label: "Problem" },
};

const DEVICE_COLORS = { phone: SERIES_COLORS[0], tablet: SERIES_COLORS[1], desktop: SERIES_COLORS[2] };

function ago(iso: string | null, now: number): string {
  if (!iso) return "never";
  const mins = Math.round((now - Date.parse(iso)) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function seconds(s: number | null): string {
  if (s === null) return "–";
  return s < 90 ? `${Math.round(s)}s` : `${(s / 60).toFixed(1)} min`;
}

/** Signed change vs an earlier period; up is good unless `upIsBad`. */
function Delta({ now, before, label, upIsBad = false }: { now: number; before: number; label: string; upIsBad?: boolean }) {
  const pct = percentChange(now, before);
  if (pct === null) return <span className="text-xs text-gray-400">no earlier data</span>;
  const good = pct === 0 ? null : (pct > 0) !== upIsBad;
  return (
    <span className={`text-xs font-semibold ${good === null ? "text-gray-500" : good ? "text-green-700" : "text-red-700"}`}>
      {pct > 0 ? "▲" : pct < 0 ? "▼" : "–"} {Math.abs(pct)}% <span className="font-normal text-gray-500">{label}</span>
    </span>
  );
}

function Tile({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3">
      <p className="text-xs font-semibold text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-gray-900">{value}</p>
      <div className="mt-1 min-h-4">{children}</div>
    </div>
  );
}

function HealthCard({
  title,
  level,
  value,
  children,
}: {
  title: string;
  level: HealthLevel;
  value: string;
  children?: React.ReactNode;
}) {
  const s = STATUS[level];
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-gray-500">{title}</p>
        <span className="flex items-center gap-1 text-xs font-semibold text-gray-700">
          <span
            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold text-white"
            style={{ background: s.color }}
            aria-hidden
          >
            {s.icon}
          </span>
          {s.label}
        </span>
      </div>
      <p className="mt-1 text-lg font-semibold text-gray-900">{value}</p>
      <div className="text-xs text-gray-500">{children}</div>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold text-gray-900">{title}</h2>
        {note && <p className="text-xs text-gray-500">{note}</p>}
      </div>
      {children}
    </section>
  );
}

export default function ServiceDashboard({ stats }: { stats: ServiceStats }) {
  const now = Date.parse(stats.generated_at);
  const [peopleFilter, setPeopleFilter] = useState<"all" | "active" | "inactive">("all");
  const { actives, accounts, health, work, daily } = stats;
  const days = daily.map((d) => d.day);
  const period = `${stats.days} days`;
  const prevLabel = `vs ${stats.days} days before`;

  const last30 = daily.slice(-30);
  const avgDau = last30.length ? last30.reduce((a, d) => a + d.dau, 0) / last30.length : 0;
  const stickiness = actives.mau ? Math.round((avgDau / actives.mau) * 100) : 0;

  const scanner = worstHealth([
    scannerHealth(health.inboxes.oldest_check, health.inboxes.active, now),
    scannerHealth(health.watches.oldest_check, health.watches.active, now),
    health.inboxes.errors.length || health.watches.errors ? "warning" : "good",
  ]);
  const errors = errorHealth(health.errors_24h);
  const film = filmHealth(health);
  const overall = worstHealth([scanner, errors, film]);
  const trackingStale = stats.last_event_at ? now - Date.parse(stats.last_event_at) > 24 * 3600_000 : true;

  // Page views grouped by feature.
  const grouped = new Map<string, { views: number; prev_views: number; users: Set<string>; prev: Set<string> }>();
  for (const r of stats.routes) {
    const name = routeFeature(r.route);
    const f = grouped.get(name) ?? { views: 0, prev_views: 0, users: new Set<string>(), prev: new Set<string>() };
    f.views += r.views;
    f.prev_views += r.prev_views;
    r.user_ids.forEach((u) => f.users.add(u));
    r.prev_user_ids.forEach((u) => f.prev.add(u));
    grouped.set(name, f);
  }
  const featureRows = [...grouped.entries()]
    .map(([name, f]) => [name, { views: f.views, prev_views: f.prev_views, users: f.users.size, prev_users: f.prev.size }] as const)
    .filter(([, f]) => f.views || f.prev_views)
    .sort((a, b) => b[1].users - a[1].users || b[1].views - a[1].views);
  const maxFeatureUsers = Math.max(1, ...featureRows.map(([, f]) => f.users));

  const k = (kind: string) => stats.kinds[kind] ?? { events: 0, users: 0, prev_events: 0, prev_users: 0 };
  const clips = k("clip_request");
  const actions = [
    { label: "Sign-ins", ...k("login") },
    { label: "Plays watched in film review", ...k("film_play") },
    { label: "Clip downloads asked for", ...clips },
    { label: "Files downloaded", ...k("film_download") },
  ];

  const deviceUsers = (d: "phone" | "tablet" | "desktop") => stats.devices.find((x) => x.device === d)?.users ?? 0;

  const people = stats.users.filter((u) =>
    peopleFilter === "all" ? true : peopleFilter === "active" ? u.active_days > 0 : u.active_days === 0,
  );

  return (
    <div>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Service dashboard</h1>
          <p className="text-sm text-gray-600">
            Usage and health of RouteRunnr. Updated {dateTime(stats.generated_at)}.
            {stats.tracking_since && <> Activity tracked since {dateTime(stats.tracking_since)}.</>}
          </p>
        </div>
        <nav className="flex rounded-xl border border-gray-300 bg-white p-0.5 text-sm font-semibold" aria-label="Period">
          {SERVICE_PERIODS.map((p) => (
            <Link
              key={p}
              href={`/admin/service?days=${p}`}
              className={`rounded-lg px-3 py-1.5 ${p === stats.days ? "bg-gray-900 text-white" : "text-gray-600 hover:bg-gray-100"}`}
              aria-current={p === stats.days ? "page" : undefined}
            >
              {p} days
            </Link>
          ))}
        </nav>
      </div>

      {/* ---------- Health ---------- */}
      <Section title="System health">
        <div
          className="mb-3 flex items-center gap-2 rounded-xl border border-gray-200 bg-white p-3 text-sm font-semibold text-gray-800"
          role="status"
        >
          <span
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-white"
            style={{ background: STATUS[overall].color }}
            aria-hidden
          >
            {STATUS[overall].icon}
          </span>
          {overall === "good"
            ? "All systems healthy."
            : overall === "warning"
              ? "Mostly healthy. A few things need a look below."
              : "Something's wrong. See the red cards below."}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <HealthCard title="Errors (last 24 h)" level={errors} value={`${health.errors_24h}`}>
            {health.errors_7d} in 7 days · <Delta now={health.errors_7d} before={health.errors_prev_7d} label="vs week before" upIsBad />
          </HealthCard>
          <HealthCard
            title="Film processing"
            level={film}
            value={`${health.cameras.ready}/${health.cameras.total} cameras ready`}
          >
            {health.cameras.failed} failed · {health.cameras.running} running
            {health.cameras.stuck + health.exports.stuck > 0 && (
              <> · <strong className="text-red-700">{health.cameras.stuck + health.exports.stuck} stuck</strong></>
            )}
          </HealthCard>
          <HealthCard
            title={`Download cuts (${period})`}
            level={health.exports.failed ? (health.exports.failed / Math.max(health.exports.total, 1) > 0.25 ? "critical" : "warning") : "good"}
            value={`${health.exports.ready}/${health.exports.total} succeeded`}
          >
            Typical {seconds(health.exports.p50_seconds)} · slowest 10% {seconds(health.exports.p90_seconds)}
          </HealthCard>
          <HealthCard title="Google Drive film scanner" level={scanner} value={`Checked ${ago(health.inboxes.oldest_check, now)}`}>
            Runs every 20 min · {health.inboxes.active} inbox{health.inboxes.active === 1 ? "" : "es"}, {health.watches.active} game
            folder{health.watches.active === 1 ? "" : "s"}
          </HealthCard>
        </div>

        {trackingStale && (
          <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
            No activity logged in the last 24 hours. If people have been using RouteRunnr, activity tracking may be broken.
          </p>
        )}

        {(health.failed_cameras.length > 0 || health.inboxes.errors.length > 0) && (
          <div className="mt-3 space-y-1 rounded-xl border border-gray-200 bg-white p-3 text-sm">
            {health.failed_cameras.map((c, i) => (
              <FailedCameraRow key={c.id ?? i} camera={c} ago={ago(c.updated_at, now)} />
            ))}
            {health.inboxes.errors.map((e, i) => (
              <p key={`i${i}`}>
                Inbox {e.folder ?? ""}: {e.error}
              </p>
            ))}
          </div>
        )}
      </Section>

      {/* ---------- Active users ---------- */}
      <Section title="Active users" note="Someone is active on a day they open any page. Days are Pacific time.">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="DAU · today" value={compact(actives.dau)}>
            <Delta now={actives.dau} before={actives.dau_yesterday} label="vs yesterday" />
          </Tile>
          <Tile label="WAU · last 7 days" value={compact(actives.wau)}>
            <Delta now={actives.wau} before={actives.wau_prev} label="vs week before" />
          </Tile>
          <Tile label="MAU · last 30 days" value={compact(actives.mau)}>
            <Delta now={actives.mau} before={actives.mau_prev} label="vs 30 days before" />
          </Tile>
          <Tile label="Stickiness · DAU/MAU" value={`${stickiness}%`}>
            <span className="text-xs text-gray-500">avg {avgDau.toFixed(1)} a day of {actives.mau}</span>
          </Tile>
        </div>
        <div className="mt-3 rounded-xl border border-gray-200 bg-white p-3">
          <LineChart
            days={days}
            series={[
              { name: "DAU", color: SERIES_COLORS[0], values: daily.map((d) => d.dau) },
              { name: "WAU", color: SERIES_COLORS[1], values: daily.map((d) => d.wau) },
              { name: "MAU", color: SERIES_COLORS[2], values: daily.map((d) => d.mau) },
            ]}
          />
          <div className="mt-2 flex flex-wrap gap-4 text-xs text-gray-600">
            {["DAU · daily", "WAU · trailing 7 days", "MAU · trailing 30 days"].map((l, i) => (
              <span key={l} className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 rounded" style={{ background: SERIES_COLORS[i] }} />
                {l}
              </span>
            ))}
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label={`People active · ${period}`} value={compact(actives.period_users)}>
            <Delta now={actives.period_users} before={actives.prev_period_users} label={prevLabel} />
          </Tile>
          <Tile label={`Sessions · ${period}`} value={compact(stats.sessions.count)}>
            <span className="text-xs text-gray-500">
              typical {stats.sessions.median_minutes === null ? "–" : `${Math.max(1, Math.round(stats.sessions.median_minutes))} min`} ·{" "}
              {stats.sessions.avg_views === null ? "–" : stats.sessions.avg_views.toFixed(1)} pages each
            </span>
          </Tile>
          <Tile label="Accounts" value={compact(accounts.approved)}>
            <span className="text-xs text-gray-500">
              {accounts.pending} waiting for approval · {accounts.never_signed_in} never signed in
            </span>
          </Tile>
          <Tile label={`New sign-ups · ${period}`} value={compact(accounts.new_in_period)}>
            <Delta now={accounts.new_in_period} before={accounts.new_prev_period} label={prevLabel} />
          </Tile>
        </div>
      </Section>

      {/* ---------- Activity by day ---------- */}
      <Section title="Activity by day" note="Point at a bar for that day.">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <MiniBars title="Page views" days={days} values={daily.map((d) => d.page_views)} />
          <MiniBars title="Sessions" days={days} values={daily.map((d) => d.sessions)} />
          <MiniBars title="Sign-ins" days={days} values={daily.map((d) => d.logins)} />
          <MiniBars title="New sign-ups" days={days} values={daily.map((d) => d.signups)} />
          <MiniBars title="Stat edits (scoring)" days={days} values={daily.map((d) => d.stat_edits)} />
          <MiniBars title="Plays watched" days={days} values={daily.map((d) => d.film_plays)} />
          <MiniBars title="Downloads" days={days} values={daily.map((d) => d.downloads)} />
          <MiniBars title="Errors" days={days} values={daily.map((d) => d.client_errors + d.server_errors)} />
        </div>
      </Section>

      {/* ---------- Features ---------- */}
      <Section title="Feature usage" note={`Last ${period}, ${prevLabel}.`}>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-gray-500">
                <tr>
                  <th className="p-2 font-semibold">Page</th>
                  <th className="p-2 font-semibold">People</th>
                  <th className="p-2 text-right font-semibold">Views</th>
                  <th className="p-2 text-right font-semibold">Change</th>
                </tr>
              </thead>
              <tbody>
                {featureRows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-3 text-center text-gray-500">
                      No page views yet.
                    </td>
                  </tr>
                )}
                {featureRows.map(([name, f]) => (
                  <tr key={name} className="border-t border-gray-100">
                    <td className="p-2 font-medium text-gray-800">{name}</td>
                    <td className="p-2">
                      <div className="flex items-center gap-2">
                        <span className="w-6 text-right tabular-nums">{f.users}</span>
                        <span
                          className="h-2 rounded-r"
                          style={{ width: `${(f.users / maxFeatureUsers) * 80}px`, background: SERIES_COLORS[0] }}
                        />
                      </div>
                    </td>
                    <td className="p-2 text-right tabular-nums">{compact(f.views)}</td>
                    <td className="p-2 text-right">
                      <Delta now={f.views} before={f.prev_views} label="" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-3">
            <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-gray-500">
                  <tr>
                    <th className="p-2 font-semibold">Action</th>
                    <th className="p-2 text-right font-semibold">Times</th>
                    <th className="p-2 text-right font-semibold">People</th>
                    <th className="p-2 text-right font-semibold">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {actions.map((a) => (
                    <tr key={a.label} className="border-t border-gray-100">
                      <td className="p-2 font-medium text-gray-800">{a.label}</td>
                      <td className="p-2 text-right tabular-nums">{compact(a.events)}</td>
                      <td className="p-2 text-right tabular-nums">{a.users}</td>
                      <td className="p-2 text-right">
                        <Delta now={a.events} before={a.prev_events} label="" />
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t border-gray-100">
                    <td className="p-2 font-medium text-gray-800">Stat edits while scoring</td>
                    <td className="p-2 text-right tabular-nums">{compact(work.stat_edits)}</td>
                    <td className="p-2 text-right tabular-nums">{work.scorers}</td>
                    <td className="p-2 text-right">
                      <Delta now={work.stat_edits} before={work.stat_edits_prev} label="" />
                    </td>
                  </tr>
                  <tr className="border-t border-gray-100">
                    <td className="p-2 font-medium text-gray-800">Games created</td>
                    <td className="p-2 text-right tabular-nums">{work.games_created}</td>
                    <td className="p-2 text-right text-gray-400">–</td>
                    <td className="p-2 text-right">
                      <Delta now={work.games_created} before={work.games_created_prev} label="" />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="grid grid-cols-3 gap-3 text-sm">
              <Tile label="Cameras added" value={`${work.cameras_added}`} />
              <Tile label="Download cuts made" value={`${work.cuts_made}`}>
                {clips.events > 0 && (
                  <span className="text-xs text-gray-500">
                    {Math.round(((clips.events - work.cuts_made) / clips.events) * 100)}% reused
                  </span>
                )}
              </Tile>
              <Tile label="Feedback" value={`${work.feedback}`}>
                <Link href="/admin/feedback" className="text-xs text-blue-600 underline">
                  {work.feedback_open} open
                </Link>
              </Tile>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-3">
              <p className="mb-2 text-sm font-semibold text-gray-700">Devices · people in the last {period}</p>
              <SegmentBar
                parts={(["phone", "tablet", "desktop"] as const).map((d) => ({
                  label: d,
                  value: deviceUsers(d),
                  color: DEVICE_COLORS[d],
                }))}
              />
              <div className="mt-2 flex flex-wrap gap-4 text-xs text-gray-600">
                {(["phone", "tablet", "desktop"] as const).map((d) => (
                  <span key={d} className="flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: DEVICE_COLORS[d] }} />
                    <strong className="text-gray-900">{deviceUsers(d)}</strong> {d === "phone" ? "Phone" : d === "tablet" ? "Tablet" : "Computer"}
                  </span>
                ))}
                <span>
                  <strong className="text-gray-900">{stats.installed_users}</strong> using the home-screen app
                </span>
              </div>
            </div>
          </div>
        </div>
      </Section>

      {/* ---------- Teams ---------- */}
      <Section title="Teams" note={`Active = members who used RouteRunnr in the last ${period}.`}>
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500">
              <tr>
                <th className="p-2 font-semibold">Team</th>
                <th className="p-2 text-right font-semibold">Active</th>
                <th className="p-2 text-right font-semibold">Members</th>
                <th className="p-2 text-right font-semibold">Fans</th>
                <th className="p-2 text-right font-semibold">Page views</th>
                <th className="p-2 text-right font-semibold">Plays watched</th>
                <th className="p-2 text-right font-semibold">Last activity</th>
              </tr>
            </thead>
            <tbody>
              {stats.teams.map((t) => (
                <tr key={t.id} className="border-t border-gray-100">
                  <td className="p-2 font-medium">
                    <Link href={`/teams/${t.id}`} className="text-blue-700 underline">
                      {t.name}
                    </Link>
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {t.active_users}/{t.members + t.fans}
                  </td>
                  <td className="p-2 text-right tabular-nums">{t.members}</td>
                  <td className="p-2 text-right tabular-nums">{t.fans}</td>
                  <td className="p-2 text-right tabular-nums">{compact(t.page_views)}</td>
                  <td className="p-2 text-right tabular-nums">{compact(t.film_plays)}</td>
                  <td className="p-2 text-right text-gray-500">{ago(t.last_active, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {/* ---------- People ---------- */}
      <Section title="People" note="Approved and waiting accounts.">
        <div className="mb-2 flex gap-1 text-sm font-semibold">
          {(
            [
              ["all", `All (${stats.users.length})`],
              ["active", `Active in ${period}`],
              ["inactive", `Not active in ${period}`],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              onClick={() => setPeopleFilter(v)}
              className={`rounded-lg px-3 py-1 ${peopleFilter === v ? "bg-gray-900 text-white" : "bg-white text-gray-600 ring-1 ring-gray-300"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="max-h-[32rem] overflow-auto rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white text-left text-xs text-gray-500">
              <tr>
                <th className="p-2 font-semibold">Person</th>
                <th className="p-2 font-semibold">Teams</th>
                <th className="p-2 text-right font-semibold">Last active</th>
                <th className="p-2 text-right font-semibold">Days active</th>
                <th className="p-2 text-right font-semibold">Views</th>
                <th className="p-2 text-right font-semibold">Plays</th>
                <th className="p-2 text-right font-semibold">Downloads</th>
              </tr>
            </thead>
            <tbody>
              {people.map((u) => (
                <tr key={u.user_id} className="border-t border-gray-100 align-top">
                  <td className="p-2">
                    <p className="font-medium text-gray-900">
                      {u.name || u.email}
                      {u.status === "pending" && (
                        <span className="ml-1 rounded bg-amber-100 px-1 text-xs text-amber-900">waiting</span>
                      )}
                    </p>
                    {u.name && <p className="text-xs text-gray-500">{u.email}</p>}
                  </td>
                  <td className="p-2 text-xs text-gray-600">
                    {u.teams.map((t) => `${t.team} (${t.role.replace("_", " ")})`).join(", ") || "–"}
                  </td>
                  <td className="p-2 text-right whitespace-nowrap text-gray-600">
                    {u.last_active ? ago(u.last_active, now) : u.last_sign_in_at ? `signed in ${ago(u.last_sign_in_at, now)}` : "never"}
                  </td>
                  <td className="p-2 text-right tabular-nums">{u.active_days}</td>
                  <td className="p-2 text-right tabular-nums">{u.page_views}</td>
                  <td className="p-2 text-right tabular-nums">{u.film_plays}</td>
                  <td className="p-2 text-right tabular-nums">{u.downloads}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {accounts.unconfirmed.length > 0 && (
          <div className="mt-3 rounded-xl border border-gray-200 bg-white p-3 text-sm">
            <p className="font-semibold text-gray-800">Signed up but haven&apos;t confirmed their email (last 30 days)</p>
            <ul className="mt-1 space-y-0.5 text-gray-600">
              {accounts.unconfirmed.map((u) => (
                <li key={u.email}>
                  {u.email} · signed up {ago(u.created_at, now)}
                  {u.sent_at && <> · last email sent {ago(u.sent_at, now)}</>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      {/* ---------- Errors ---------- */}
      <Section title="Errors" note="Browser and server errors, last 7 days.">
        {health.top_errors.length === 0 ? (
          <p className="rounded-xl border border-gray-200 bg-white p-3 text-sm text-gray-500">No errors logged. 🎉</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-gray-500">
                <tr>
                  <th className="p-2 font-semibold">Error</th>
                  <th className="p-2 font-semibold">Where</th>
                  <th className="p-2 text-right font-semibold">Times</th>
                  <th className="p-2 text-right font-semibold">People</th>
                  <th className="p-2 text-right font-semibold">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {health.top_errors.map((e, i) => (
                  <tr key={i} className="border-t border-gray-100 align-top">
                    <td className="p-2">
                      <span className="mr-1 rounded bg-gray-100 px-1 text-xs text-gray-600">
                        {e.kind === "server_error" ? "server" : "browser"}
                      </span>
                      <span className="break-words text-gray-900">{e.message}</span>
                    </td>
                    <td className="p-2 text-xs text-gray-600">{e.route ?? "–"}</td>
                    <td className="p-2 text-right tabular-nums">{e.count}</td>
                    <td className="p-2 text-right tabular-nums">{e.users}</td>
                    <td className="p-2 text-right whitespace-nowrap text-gray-500">{ago(e.last_seen, now)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {health.recent_errors.length > 0 && (
          <details className="mt-3 rounded-xl border border-gray-200 bg-white p-3 text-sm">
            <summary className="cursor-pointer font-semibold text-gray-800">
              Latest {health.recent_errors.length} errors
            </summary>
            <ul className="mt-2 space-y-2">
              {health.recent_errors.map((e, i) => (
                <li key={i} className="border-t border-gray-100 pt-2">
                  <p className="text-xs text-gray-500">
                    {dateTime(e.at)} · {e.kind === "server_error" ? "server" : "browser"} · {e.route ?? "–"}
                    {e.source && <> · {e.source}</>} · {e.email ?? "signed out"}
                  </p>
                  <p className="break-words text-gray-900">{e.message || "(no message)"}</p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Section>
    </div>
  );
}

/** One failed or stuck camera: what went wrong, a link to its game's Film page, and Retry. */
function FailedCameraRow({ camera: c, ago }: { camera: ServiceStats["health"]["failed_cameras"][number]; ago: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const filmHref = c.team_id && c.game_id ? `/teams/${c.team_id}/games/${c.game_id}/film` : null;

  async function retry() {
    if (!c.id) return;
    setState("busy");
    setError(null);
    try {
      const res = await fetch(`/api/film/cameras/${c.id}/retry`, { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Couldn't restart it (${res.status}).`);
      }
      setState("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't restart it.");
      setState("idle");
    }
  }

  return (
    <div className="border-b border-gray-100 pb-2 last:border-0 last:pb-0">
      <p>
        <strong>{c.team}</strong> vs {c.opponent ?? "?"}
        {c.game_date ? ` (${new Date(c.game_date).toLocaleDateString()})` : ""}: {c.name} —{" "}
        {c.error ?? "stuck processing"} <span className="text-xs text-gray-500">({ago})</span>
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-3 text-sm">
        {filmHref && (
          <Link href={filmHref} className="font-semibold text-blue-700 underline">
            Open film ›
          </Link>
        )}
        {c.id && c.status === "failed" && state !== "done" && (
          <button type="button" onClick={retry} disabled={state === "busy"} className="font-semibold text-blue-700 underline disabled:opacity-50">
            {state === "busy" ? "Retrying…" : "Retry"}
          </button>
        )}
        {state === "done" && <span className="text-green-700">Restarted. Progress shows on the Film page.</span>}
        {error && <span className="text-red-700">{error}</span>}
      </div>
    </div>
  );
}
