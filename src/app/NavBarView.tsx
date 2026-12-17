"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import FeedbackButton from "@/components/feedback/FeedbackButton";
import { can, type TeamRole } from "@/lib/permissions";
import type { Crumb, GameTab } from "@/lib/nav";

export interface MenuTeam {
  id: string;
  name: string;
  role: TeamRole | null;
  /** The active season, for the menu's Season and Stats links. */
  season: { id: string; name: string } | null;
}

export interface NavBarViewProps {
  pathname: string;
  /** Film review is a dark page. */
  dark: boolean;
  currentTeamId?: string;
  teams: MenuTeam[];
  crumbs: Crumb[];
  tabs: GameTab[];
  activeTab?: string;
  /** Site admins: what's waiting. */
  admin: { pending: number; feedback: number } | null;
  email: string;
  signingOut: boolean;
  onSignOut: () => void;
}

/** What the top bar shows (TopBar looks it all up). */
export default function NavBarView({
  pathname,
  dark,
  currentTeamId,
  teams,
  crumbs,
  tabs,
  activeTab,
  admin,
  email,
  signingOut,
  onSignOut,
}: NavBarViewProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // The menu closes on a tap outside it or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const layout = layoutFor(pathname);
  const chip = `shrink-0 rounded-md border px-2 py-0.5 font-bold sm:rounded-lg sm:px-3 sm:py-1.5 ${
    dark
      ? "border-gray-700 bg-gray-900 text-gray-200 hover:bg-gray-800"
      : "border-gray-300 bg-white/70 text-gray-700 hover:bg-white"
  }`;
  const menuLink = "block rounded-lg px-3 py-2 text-gray-800 hover:bg-gray-100";
  const subLink = "rounded-md px-2 py-1 text-xs font-semibold text-blue-700 ring-1 ring-blue-100 hover:bg-blue-50";
  return (
    // Lined up with the page's content column (pages differ in width and padding).
    // Sits on the body's background, the same one the pages use (the stream
    // overlay forces its own background transparent).
    <nav aria-label="Site" className={`w-full pt-3 sm:pt-4 ${layout.outer} ${dark ? "bg-gray-950" : ""}`}>
      <div
        className={`mx-auto flex ${layout.width} ${layout.inner} items-center gap-2 text-xs sm:gap-3 sm:text-sm ${dark ? "text-gray-400" : "text-gray-500"}`}
      >
        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-haspopup="true"
            className={chip}
          >
            ☰ Menu
          </button>
          {open && (
            <div
              // Any link in here takes you somewhere, so close on the way.
              onClick={(e) => {
                if ((e.target as Element).closest("a")) setOpen(false);
              }}
              className="absolute left-0 top-full z-50 mt-2 max-h-[75vh] w-72 overflow-y-auto rounded-xl bg-white p-2 text-sm text-gray-700 shadow-2xl ring-1 ring-black/10"
            >
              <Link href="/" className={`${menuLink} font-bold`}>
                Home
              </Link>
              {teams.length > 0 && (
                <p className="px-3 pb-1 pt-3 text-xs font-bold uppercase tracking-wide text-gray-400">Your teams</p>
              )}
              {teams.map((t) => (
                <div
                  key={t.id}
                  className={`rounded-lg px-1 py-1 ${t.id === currentTeamId ? "bg-blue-50/60" : ""}`}
                >
                  <Link href={`/teams/${t.id}`} className={`${menuLink} font-semibold`}>
                    {t.name}
                  </Link>
                  <div className="flex flex-wrap gap-1.5 px-3 pb-2">
                    {t.season && (
                      <>
                        <Link href={`/teams/${t.id}/seasons/${t.season.id}`} className={subLink}>
                          {t.season.name}
                        </Link>
                        <Link href={`/teams/${t.id}/seasons/${t.season.id}/stats`} className={subLink}>
                          Stats
                        </Link>
                      </>
                    )}
                    <Link href={`/teams/${t.id}/roster`} className={subLink}>
                      Roster
                    </Link>
                    {can(t.role, "manageMembers") && (
                      <Link href={`/teams/${t.id}/members`} className={subLink}>
                        Members
                      </Link>
                    )}
                  </div>
                </div>
              ))}
              <div className="mt-2 border-t border-gray-100 pt-2">
                {admin && (
                  <Link href="/admin" className={menuLink}>
                    Site admin
                  </Link>
                )}
                <p className="truncate px-3 pt-2 text-xs text-gray-400">Signed in as {email}</p>
                <button
                  type="button"
                  onClick={onSignOut}
                  disabled={signingOut}
                  className={`${menuLink} w-full text-left disabled:opacity-50`}
                >
                  {signingOut ? "Signing out…" : "Sign out"}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex-1" />

        {admin && admin.pending > 0 && (
          <Link
            href="/admin?status=pending"
            className="shrink-0 rounded-full bg-amber-500 px-2 py-0.5 font-bold text-white sm:px-3 sm:py-1"
            title={`${admin.pending} waiting for approval`}
          >
            {admin.pending} pending
          </Link>
        )}
        {admin && admin.feedback > 0 && (
          <Link
            href="/admin/feedback"
            className="shrink-0 rounded-full bg-blue-600 px-2 py-0.5 font-bold text-white sm:px-3 sm:py-1"
            title={`${admin.feedback} new in the feedback inbox`}
          >
            {admin.feedback} new
          </Link>
        )}
        <FeedbackButton className={chip} />
      </div>

      {crumbs.length > 0 && (
        <div
          className={`mx-auto mt-2 ${layout.width} ${layout.inner} text-sm ${dark ? "text-gray-400" : "text-gray-500"}`}
        >
          <ol className="flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap">
            {crumbs.map((c, i) => (
              // The page you're on stays whole; the steps before it shorten.
              <li key={i} className={`flex items-center gap-1 ${i === crumbs.length - 1 ? "shrink-0" : "min-w-0"}`}>
                {i > 0 && <span aria-hidden="true" className="shrink-0">›</span>}
                {c.href ? (
                  <Link
                    href={c.href}
                    className={`truncate underline decoration-gray-300 underline-offset-2 ${dark ? "text-gray-300" : "text-blue-700"}`}
                  >
                    {c.label}
                    {c.detail && <span className="hidden sm:inline"> · {c.detail}</span>}
                  </Link>
                ) : (
                  <span aria-current="page" className={`truncate font-semibold ${dark ? "text-gray-200" : "text-gray-700"}`}>
                    {c.label}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {tabs.length > 0 && (
        <div className={`mx-auto mt-3 ${layout.width} ${layout.inner}`}>
          <div
            className={`flex gap-1 overflow-x-auto rounded-xl p-1 text-sm font-bold ${dark ? "bg-gray-900" : "bg-white/70 ring-1 ring-gray-200"}`}
          >
            {tabs.map((t) => {
              const on = t.key === activeTab;
              return (
                <Link
                  key={t.key}
                  href={t.href}
                  aria-current={on ? "page" : undefined}
                  className={`flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-center ${
                    on
                      ? "bg-purple-600 text-white shadow"
                      : t.key === "live"
                        ? "text-green-700 hover:bg-green-50"
                        : dark
                          ? "text-gray-300 hover:bg-gray-800"
                          : "text-gray-600 hover:bg-white"
                  }`}
                >
                  {t.label}
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </nav>
  );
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
