"use client";

import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import NavBarView, { type MenuTeam } from "./NavBarView";
import { getMyTeamRoles, getTeams } from "@/lib/db";
import { can } from "@/lib/permissions";
import { crumbsFor, gameTabs, parseRoute, type Route } from "@/lib/nav";
import { playerLabel, seasonDisplayName, type Season } from "@/lib/types";

/**
 * The bar at the top of every signed-in page: the Menu (your teams and their
 * pages, Site admin, sign out), the path to this page, Site admin's waiting
 * count and Feedback; on a game's pages, tabs between them.
 *
 * Hidden on sign-in pages, invite links, the stream overlay, and the live
 * game screen (scorers need the room and shouldn't navigate away by accident
 * mid-game).
 */
export default function TopBar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [user, setUser] = useState<{ id: string; email: string } | null>(null);
  const [admin, setAdmin] = useState<{ pending: number; feedback: number } | null>(null);
  const [teams, setTeams] = useState<MenuTeam[] | null>(null);
  const [names, setNames] = useState<Lookups>({ seasons: {}, games: {}, players: {} });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const toUser = (u: { id: string; email?: string } | undefined | null) =>
      u ? { id: u.id, email: u.email ?? "" } : null;
    void supabase.auth.getSession().then(({ data }) => setUser(toUser(data.session?.user)));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setUser(toUser(session?.user)));
    return () => data.subscription.unsubscribe();
  }, [supabase]);

  // Site admins: what's waiting, refreshed as they move around.
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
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
  }, [supabase, userId, pathname]);

  // Your teams for the menu, refreshed as you move around (a new team or
  // season shows up on the next page).
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void loadMenuTeams(supabase, userId).then((t) => {
      if (!cancelled && t) setTeams(t);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, userId, pathname]);

  // Names for the path line: this page's season, game and player.
  const route = useMemo(() => parseRoute(pathname, searchParams), [pathname, searchParams]);
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void loadNames(supabase, route, names).then((found) => {
      if (!cancelled && found) setNames((n) => mergeLookups(n, found));
    });
    return () => {
      cancelled = true;
    };
    // names is only read to skip what's already known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, userId, route]);

  if (!user || hiddenOn(pathname)) return null;

  async function signOut() {
    setBusy(true);
    await supabase.auth.signOut();
    router.push("/auth/login");
    router.refresh();
  }

  const team = teams?.find((t) => t.id === route.teamId);
  const game = route.gameId ? names.games[route.gameId] : undefined;
  const seasonId = route.seasonId ?? game?.seasonId ?? undefined;
  const crumbs = crumbsFor(route, {
    team: team?.name,
    season: seasonId && names.seasons[seasonId] ? { id: seasonId, name: names.seasons[seasonId] } : undefined,
    game,
    player: route.playerId ? names.players[route.playerId] : undefined,
  });
  // Not on the live screen (no bar there) or film review (the video needs the room).
  const inGame =
    route.gameId && route.section && route.section !== "live" && route.section !== "watch" ? route.gameId : null;
  const tabs =
    inGame && route.teamId && game
      ? gameTabs(route.teamId, inGame, {
          canScore: can(team?.role, "scoreGame"),
          seesHistory: team?.role === "admin" || Boolean(admin),
          completed: game.status === "completed",
        })
      : [];
  return (
    <NavBarView
      pathname={pathname}
      dark={route.section === "watch"}
      currentTeamId={route.teamId}
      teams={teams ?? []}
      crumbs={crumbs}
      tabs={tabs}
      activeTab={route.section}
      admin={admin}
      email={user.email}
      signingOut={busy}
      onSignOut={signOut}
    />
  );
}

// ---------- Lookups ----------


async function loadMenuTeams(supabase: SupabaseClient, userId: string): Promise<MenuTeam[] | null> {
  try {
    const [teams, roles] = await Promise.all([getTeams(supabase), getMyTeamRoles(supabase, userId)]);
    if (teams.length === 0) return [];
    const { data } = await supabase
      .from("rr_seasons")
      .select("id, team_id, year, term")
      .in("team_id", teams.map((t) => t.id))
      .eq("is_active", true);
    const seasons = new Map(
      ((data ?? []) as { id: string; team_id: string; year: number; term: string }[]).map((s) => [
        s.team_id,
        { id: s.id, name: seasonDisplayName(s.year, s.term as Season["term"]) },
      ]),
    );
    return teams
      .map((t) => ({ id: t.id, name: t.name, role: roles.get(t.id) ?? null, season: seasons.get(t.id) ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return null;
  }
}

interface Lookups {
  seasons: Record<string, string>;
  games: Record<string, { opponent: string; date: string; seasonId: string | null; status: string }>;
  players: Record<string, string>;
}

function mergeLookups(a: Lookups, b: Partial<Lookups>): Lookups {
  return {
    seasons: { ...a.seasons, ...b.seasons },
    games: { ...a.games, ...b.games },
    players: { ...a.players, ...b.players },
  };
}

/** Looks up the names this page's path line needs that aren't known yet. */
async function loadNames(supabase: SupabaseClient, route: Route, known: Lookups): Promise<Partial<Lookups> | null> {
  const found: Partial<Lookups> = {};
  try {
    let seasonId = route.seasonId;
    if (route.gameId) {
      const { data } = await supabase
        .from("rr_games")
        .select("opponent_name, game_date, season_id, status")
        .eq("id", route.gameId)
        .maybeSingle();
      if (data) {
        found.games = {
          [route.gameId]: {
            opponent: data.opponent_name,
            date: data.game_date,
            seasonId: data.season_id,
            status: data.status,
          },
        };
        seasonId = data.season_id ?? undefined;
      }
    }
    if (seasonId && !known.seasons[seasonId]) {
      const { data } = await supabase.from("rr_seasons").select("year, term").eq("id", seasonId).maybeSingle();
      if (data) found.seasons = { [seasonId]: seasonDisplayName(data.year, data.term) };
    }
    if (route.playerId && !known.players[route.playerId]) {
      const { data } = await supabase.from("rr_players").select("name, number").eq("id", route.playerId).maybeSingle();
      if (data) found.players = { [route.playerId]: playerLabel(data) };
    }
  } catch {
    return null;
  }
  return found;
}

function hiddenOn(pathname: string): boolean {
  if (/^\/(auth|invite|overlay)(\/|$)/.test(pathname)) return true;
  // The live game screen: /teams/<id>/games/<gid> (its sub-pages keep the bar).
  if (/^\/teams\/[^/]+\/games\/(?!new$)[^/]+\/?$/.test(pathname)) return true;
  return false;
}
