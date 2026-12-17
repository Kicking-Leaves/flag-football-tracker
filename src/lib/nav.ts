// Where a page sits in the app, for the path line and game tabs in the top
// bar. Pure, so it can be tested; the names come from the top bar's lookups.

export type GameSection = "stats" | "plays" | "film" | "watch" | "history";

export interface Route {
  teamId?: string;
  seasonId?: string;
  gameId?: string;
  playerId?: string;
  /** The page within a team, a season or a game. */
  section?:
    | "team"
    | "members"
    | "roster"
    | "player"
    | "season"
    | "season-stats"
    | "new-game"
    | "live"
    | GameSection;
}

/**
 * `search` is the page's query string: the roster and the new-game form take
 * their season from `?season=` rather than the path.
 */
export function parseRoute(pathname: string, search?: URLSearchParams | null): Route {
  const querySeason = search?.get("season") || undefined;
  const parts = pathname.replace(/\/+$/, "").split("/").filter(Boolean);
  if (parts[0] !== "teams" || !parts[1] || parts[1] === "new") return {};
  const teamId = parts[1];
  const [a, b, c, d] = parts.slice(2);
  if (!a) return { teamId, section: "team" };
  if (a === "members" && !b) return { teamId, section: "members" };
  if (a === "roster" && !b) return { teamId, seasonId: querySeason, section: "roster" };
  if (a === "players" && b && !c) return { teamId, playerId: b, section: "player" };
  if (a === "seasons" && b) {
    if (!c) return { teamId, seasonId: b, section: "season" };
    if (c === "stats" && !d) return { teamId, seasonId: b, section: "season-stats" };
  }
  if (a === "games" && b === "new" && !c) return { teamId, seasonId: querySeason, section: "new-game" };
  if (a === "games" && b) {
    if (!c) return { teamId, gameId: b, section: "live" };
    if (c === "film" && d === "watch") return { teamId, gameId: b, section: "watch" };
    if ((c === "stats" || c === "plays" || c === "film" || c === "history") && !d) {
      return { teamId, gameId: b, section: c };
    }
  }
  return { teamId };
}

export interface Crumb {
  label: string;
  /** Extra detail shown when there's room (a game's date). */
  detail?: string;
  href?: string;
}

export interface NavNames {
  team?: string;
  season?: { id: string; name: string };
  game?: { opponent: string; date: string; seasonId: string | null };
  player?: string;
}

const SECTION_LABELS: Partial<Record<NonNullable<Route["section"]>, string>> = {
  members: "Members",
  roster: "Roster",
  "season-stats": "Stats",
  "new-game": "New game",
  stats: "Stats",
  plays: "Plays",
  film: "Film",
  watch: "Review",
  history: "History",
};

/** "Dec 16" from a game's yyyy-mm-dd date. */
export function shortDate(date: string): string {
  const d = new Date(`${date.slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * The path line for a page: team › season › game › page. Every step but the
 * last links back; a step whose name hasn't loaded yet is left out.
 */
export function crumbsFor(route: Route, names: NavNames): Crumb[] {
  const { teamId, section } = route;
  if (!teamId || !section || section === "team" || section === "live") return [];
  const crumbs: Crumb[] = [{ label: names.team ?? "Team", href: `/teams/${teamId}` }];

  const seasonId = route.seasonId ?? (route.gameId ? names.game?.seasonId : undefined) ?? undefined;
  if (seasonId && names.season?.id === seasonId) {
    crumbs.push({ label: names.season.name, href: `/teams/${teamId}/seasons/${seasonId}` });
  }
  if (route.gameId && names.game) {
    crumbs.push({
      label: `vs ${names.game.opponent}`,
      detail: shortDate(names.game.date),
      href: `/teams/${teamId}/games/${route.gameId}/stats`,
    });
  }
  if (section === "watch" && route.gameId) {
    crumbs.push({ label: "Film", href: `/teams/${teamId}/games/${route.gameId}/film` });
  }
  if (section === "player") crumbs.push({ label: names.player ?? "Player" });
  else if (section !== "season") {
    const label = SECTION_LABELS[section];
    if (label) crumbs.push({ label });
  }
  // The last step is where you are.
  if (crumbs.length > 0) delete crumbs[crumbs.length - 1].href;
  return crumbs;
}

export interface GameTab {
  key: GameSection | "live";
  label: string;
  href: string;
}

/** Tabs across a game's pages. History is for team admins and site admins. */
export function gameTabs(
  teamId: string,
  gameId: string,
  opts: { canScore: boolean; seesHistory: boolean; completed: boolean },
): GameTab[] {
  const base = `/teams/${teamId}/games/${gameId}`;
  const tabs: GameTab[] = [
    { key: "stats", label: "Stats", href: `${base}/stats` },
    { key: "plays", label: "Plays", href: `${base}/plays` },
    { key: "film", label: "Film", href: `${base}/film` },
  ];
  if (opts.seesHistory) tabs.push({ key: "history", label: "History", href: `${base}/history` });
  if (opts.canScore && !opts.completed) tabs.push({ key: "live", label: "Score ▸", href: base });
  return tabs;
}
