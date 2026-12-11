// Domain types for the flag-football game tracker.
// These mirror the legacy app.jsx in-memory shape so business logic from
// the source files can be reused with minimal change.

// ---------- Persistent entities ----------

/** A high school (or club) that groups a coach's teams, e.g. JV + Varsity. */
export interface School {
  id: string;
  owner_id: string;
  name: string;
  created_at?: string;
}

/**
 * One person at a school. Roster entries (`Player`) on any of the school's
 * teams link here, so the same athlete on JV and Varsity is recognized as one.
 */
export interface Athlete {
  id: string;
  school_id: string;
  name: string;
  graduation_year?: number | null;
  created_at?: string;
}

export interface Team {
  id: string;
  owner_id: string;
  name: string;
  /** School this team belongs to; null if not assigned. */
  school_id?: string | null;
  created_at?: string;
  player_count?: number;
}

/** Allowed values for a season's term (academic period within a year). */
export const SEASON_TERMS = ["Winter", "Spring", "Summer", "Fall"] as const;
export type SeasonTerm = (typeof SEASON_TERMS)[number];

/**
 * A team's roster + schedule for a single year/term. Persisted in the
 * `seasons` table; one season may be marked `is_active` per team at a time.
 */
export interface Season {
  id: string;
  team_id: string;
  year: number;
  term: SeasonTerm | null;
  is_active: boolean;
  created_at?: string;
  /** Computed display helper, e.g. "Winter 2025" or "2025". Not stored. */
  displayName: string;
}

/** Format a season's display name: "Winter 2025" or just "2025". */
export function seasonDisplayName(
  year: number,
  term: SeasonTerm | null | undefined,
): string {
  return term ? `${term} ${year}` : String(year);
}

export interface Player {
  id: string;
  team_id: string;
  /** Shared athlete profile at the team's school; null if unlinked. */
  athlete_id?: string | null;
  /** Null for legacy players created before seasons were introduced. */
  season_id?: string | null;
  name: string;
  number: string;
  active: boolean;
  graduation_year?: number | null;
  position_offense?: string | null;
  position_defense?: string | null;
  notes?: string | null;
  created_at?: string;
}

/** Allowed offensive positions for a roster player. Empty/null = unspecified. */
export const OFFENSE_POSITIONS = [
  "QB",
  "WR",
  "RB",
  "TE",
  "C",
  "Flex",
] as const;
export type OffensePosition = (typeof OFFENSE_POSITIONS)[number];

/** Allowed defensive positions for a roster player. Empty/null = unspecified. */
export const DEFENSE_POSITIONS = [
  "CB",
  "S",
  "LB",
  "DE",
  "DT",
  "Flex",
] as const;
export type DefensePosition = (typeof DEFENSE_POSITIONS)[number];

/** scheduled = created but scoring hasn't started. */
export type GameStatus = "scheduled" | "in_progress" | "completed";

/**
 * Scrimmages and jamborees are exhibitions: they don't count toward season
 * stats or the record. Regular and postseason games do.
 */
export const GAME_TYPES = ["scrimmage", "jamboree", "regular", "postseason"] as const;
export type GameType = (typeof GAME_TYPES)[number];
export const GAME_TYPE_LABELS: Record<GameType, string> = {
  scrimmage: "Scrimmage",
  jamboree: "Jamboree",
  regular: "Regular season",
  postseason: "Postseason",
};

/** Game types whose stats don't count toward the season. */
export const EXHIBITION_TYPES: readonly GameType[] = ["scrimmage", "jamboree"];

export function isExhibition(type: GameType | null | undefined): boolean {
  return EXHIBITION_TYPES.includes(type ?? "regular");
}

/** True when the game's stats count toward the season (not a scrimmage or jamboree). */
export function countsForSeason(game: { game_type?: GameType | null }): boolean {
  return !isExhibition(game.game_type);
}

/**
 * Which games season stats cover. "full" = regular season + postseason.
 * "jamboree" = jamboree games only, totalled on their own (they never count
 * toward the other scopes).
 */
export type SeasonScope = "regular" | "postseason" | "full" | "jamboree";
export const SEASON_SCOPES: readonly SeasonScope[] = ["regular", "postseason", "full", "jamboree"];
export const SEASON_SCOPE_LABELS: Record<SeasonScope, string> = {
  regular: "Regular season",
  postseason: "Postseason",
  full: "Full season",
  jamboree: "Jamboree",
};

export function inSeasonScope(game: { game_type?: GameType | null }, scope: SeasonScope): boolean {
  const type = game.game_type ?? "regular";
  if (scope === "jamboree") return type === "jamboree";
  if (isExhibition(type)) return false;
  return scope === "full" || type === scope;
}
export type GameResult = "win" | "loss" | "tie";

export interface Game {
  id: string;
  team_id: string;
  /** Null for legacy games created before seasons were introduced. */
  season_id?: string | null;
  opponent_name: string;
  game_date: string;
  /** Defaults to "regular" in the database. */
  game_type?: GameType;
  status: GameStatus;
  result: GameResult | null;
  game_data: GameState;
  /** Unguessable token granting read-only access to the public stream overlay. */
  overlay_token?: string;
  created_at?: string;
  updated_at?: string;
}

// ---------- Game state ----------

export type Possession = "team" | "opponent";

/** Stats tracked per player for an individual game. */
export interface PlayerStats {
  name: string;
  number: string;
  offense: {
    passAttempts: number;
    completions: number;
    incompletions: number;
    passingYards: number;
    interceptions: number;
    rushAttempts: number;
    rushingYards: number;
    receptions: number;
    receivingYards: number;
    /**
     * Every touchdown the player was part of: thrown, caught or run in. A
     * passing TD counts for the passer and the receiver, so this isn't any one
     * column; use the split counts below (from the play log) for tables.
     */
    touchdowns: number;
    /** Touchdown passes thrown (play log; see derived-stats.ts). */
    passingTouchdowns?: number;
    /** Touchdowns run in (play log). */
    rushingTouchdowns?: number;
    /** Touchdown catches (play log). */
    receivingTouchdowns?: number;
  };
  defense: {
    flagPulls: number;
    interceptions: number;
    tacklesForLoss: number;
    passDeflections: number;
    /**
     * Pulled the passer's flag before the throw. Counted from the play log
     * (see sacks.ts), so stored game blobs may not carry it.
     */
    sacks?: number;
    /** Caught an opponent's fumble before it hit the ground (play log). */
    fumbleRecoveries?: number;
    /** Interceptions and fumbles returned for a touchdown (play log). */
    touchdowns?: number;
  };
}

export interface OffenseStats {
  passAttempts: number;
  completions: number;
  passingYards: number;
  rushAttempts: number;
  rushingYards: number;
  firstDowns: number;
  touchdowns: number;
  totalPlays: number;
  interceptions: number;
}

export interface DefenseStats {
  flagPulls: number;
  interceptions: number;
  forcedPunts: number;
  turnoversOnDowns: number;
}

/** Sack totals for one game or season, counted from the play log. */
export interface SackStats {
  /** Our defense pulled the passer's flag before the throw. */
  playerSacks: number;
  /** Our defense: the passer didn't throw within the 7-second count. */
  coverageSacks: number;
  /** Our passer had their flag pulled before the throw. */
  sackedAllowed: number;
  /** Our passer didn't throw within the 7-second count. */
  coverageSacksAllowed: number;
}

/** Fumble totals for one game or season, counted from the play log. */
export interface FumbleStats {
  /** Our ball carriers' fumbles. */
  fumbles: number;
  /** Of those, caught by the defense (change of possession). */
  fumblesLost: number;
  /** Opponent fumbles our defense caught. */
  recoveries: number;
}

export interface TeamStats {
  offense: OffenseStats;
  defense: DefenseStats;
}

/** A recorded play in a game. The pre-play snapshot is captured so undo works. */
/** How a sack happened: flag pulled before the throw, or the 7-second count ran out. */
export type SackType = "player" | "coverage";
/**
 * Fumble outcome. "dead": the ball is dead where it was fumbled. "lost": the
 * defense caught it before it touched the ground and takes over there.
 */
export type FumbleResult = "dead" | "lost";

/**
 * Log entries that aren't snaps: end of the 1st half (possession = who
 * receives), start of overtime (possession = first offense), manual score
 * changes (possession = side, points = amount) and manual spot changes
 * (possession, down, lineOfScrimmage and firstDownTarget = the new spot). Kept in the log so a game can
 * be rebuilt from it after edits.
 */
/** When a separate penalty entry's foul happened: a dead-ball foul before the snap, or after the play ended. */
export type PenaltyTiming = "before_snap" | "after_play";

/** What the offended team did with a foul during a play. Offsetting: fouls on both teams. */
export type PenaltyResult = "accepted" | "declined" | "offsetting";

/**
 * Where an accepted foul during a play is walked off from (WIAA rule 10-4):
 * the previous spot wipes out the play; the spot of the foul counts the play
 * up to that spot; the end of the run counts the whole play.
 */
export type PenaltyEnforcement = "previous_spot" | "spot" | "end_of_run";

/** The play's own result before a penalty changed it, so an edit can restore it. */
export type LoggedOutcome = Pick<
  Play,
  | "yards"
  | "yardsAuto"
  | "touchdown"
  | "interception"
  | "interceptionReturnTD"
  | "fumble"
  | "fumbleReturnTD"
  | "returnSpot"
  | "safety"
  | "firstDown"
>;

/** A foul during a snap, logged on that play rather than as its own entry. */
export interface PlayPenalty {
  result: PenaltyResult;
  enforcement: PenaltyEnforcement;
  onOffense: boolean;
  /** Penalty yards; half the distance to the goal is applied when it's walked off. */
  yards: number;
  lossOfDown?: boolean;
  automaticFirstDown?: boolean;
  penaltyCode?: string;
  penaltyName?: string;
  /** Spot fouls: where the foul was, in yards from the offense's goal line. */
  spot?: number;
  /** Set by the engine when the penalty changed the play's result. */
  logged?: LoggedOutcome;
}

export type MarkerType = "half_end" | "overtime_start" | "score_adjustment" | "spot_adjustment" | "onside";

export interface Play {
  id: number;
  /** "coverage_sack" is legacy: newer games record a pass with sackType "coverage". */
  playType: "pass" | "run" | "punt" | "coverage_sack" | "penalty" | "point_after" | MarkerType;
  possession?: Possession;
  yards: number;
  complete?: boolean;
  firstDown?: boolean;
  /**
   * The engine set firstDown because the yardage reached the line to gain
   * (rather than the scorer picking it), so it's recalculated when the game
   * is replayed after an edit.
   */
  firstDownAuto?: boolean;
  /**
   * A touchdown logged without yards: the engine used the distance to the end
   * zone, so it's recalculated when the game is replayed after an edit.
   */
  yardsAuto?: boolean;
  /** Onside play that succeeded: where the ball was downed (attempting team's yard line). */
  onsideSpot?: number;
  touchdown?: boolean;
  turnover?: boolean;
  interception?: boolean;
  /** Set when the interception was returned for a touchdown. */
  interceptionReturnTD?: boolean;
  flagPull?: boolean;
  safety?: boolean;
  passDeflection?: boolean;
  /** Pass play ended in a sack (see sackType). */
  sack?: boolean;
  /** Missing on older plays with sack: true, which were player sacks. */
  sackType?: SackType;
  fumble?: FumbleResult;
  /** A lost fumble the defense returned for a touchdown. */
  fumbleReturnTD?: boolean;
  /**
   * Where the defense takes over after an interception (not returned for a
   * TD) or a returned lost fumble, measured from its own goal line. Absent on
   * a lost fumble: it takes over where the ball came out.
   */
  returnSpot?: number;
  isPunt?: boolean;
  passer?: string | null;
  receiver?: string | null;
  rusher?: string | null;
  defender?: string | null;
  /**
   * A second defender sharing a flag pull (or player sack) with defender.
   * Each gets half credit for the flag pull, tackle for loss and sack.
   */
  defender2?: string | null;
  /**
   * A foul during this play. When it's accepted or offsetting, the play's
   * yards and result here are what counted; playPenalty.logged has what the
   * scorer logged.
   */
  playPenalty?: PlayPenalty;
  /** Penalty entries: before the snap or after the play (absent on older entries). */
  penaltyTiming?: PenaltyTiming;

  /**
   * When the scorer recorded this entry, as local wall-clock time with its UTC
   * offset (e.g. "2026-11-21T19:04:32.120-08:00"). Used to line plays up with
   * video. Absent on plays recorded before timestamps existed.
   */
  recordedAt?: string;
  /**
   * When the scorer tapped Log Snap before recording this entry, in the same
   * format as recordedAt. Film windows start just before it.
   */
  snapAt?: string;
  /**
   * A coach set this play's snap from film (Set snap here). For a play added
   * after the game, recordedAt was filled in from that snap too.
   */
  timedFromFilm?: boolean;
  /** Period the play was recorded in. */
  half?: 1 | 2 | "OT";

  // Pre-play snapshot (for undo + display). On a spot_adjustment these are
  // the spot it sets instead.
  down: number;
  yardsToGo: number;
  lineOfScrimmage: number;
  firstDownTarget?: number;

  // Penalty-only fields.
  onOffense?: boolean;
  lossOfDown?: boolean;
  automaticFirstDown?: boolean;
  /** Penalty from the WIAA list (see penalties.ts), or "other". */
  penaltyCode?: string;
  /** Free-text name for an "other" penalty. */
  penaltyName?: string;

  // Point-after / overtime conversion.
  attempt?: TryPoints;
  success?: boolean;
  points?: number;
  isPointAfter?: boolean;
  isOvertimeConversion?: boolean;
  overtimeRound?: number;
}

/** Full game state — persisted to games.game_data as JSONB. */
export interface GameState {
  // Display metadata kept inside the blob for self-contained CSVs.
  teamName?: string;
  opponentName?: string;
  roster?: { id: string; name: string; number: string }[];
  /** Who had the ball first; lets the game be rebuilt from its play log. */
  firstPossession?: Possession;

  score: { team: number; opponent: number };
  possession: Possession;
  half: 1 | 2 | "OT";
  down: number;
  yardsToGo: number;
  lineOfScrimmage: number;
  firstDownTarget: number;
  plays: Play[];

  playerStats: Record<string, PlayerStats>;
  stats: TeamStats;

  isOvertime: boolean;
  overtimeRound: number;
  overtimeFirstOffense: Possession | null;

  awaitingOvertimeSetup?: boolean;
  awaitingOvertimeConversion?: boolean;
  awaitingInterceptionInfo?: boolean;
  interceptionTeam?: Possession;

  completed: boolean;
  result?: GameResult;
}

// ---------- Aggregate season stats ----------

export interface SeasonStats {
  gamesPlayed: number;
  wins: number;
  losses: number;
  ties: number;
  totalPointsFor: number;
  totalPointsAgainst: number;
  offense: OffenseStats;
  defense: DefenseStats;
  sacks: SackStats;
  fumbles: FumbleStats;
  /** Interceptions and fumbles returned for a TD: by our defense, and against us. */
  returnTouchdowns: { ours: number; allowed: number };
  /** Aggregated by player id (string uuid). */
  playerStats: Record<string, PlayerStats>;
}

// ---------- Engine action payload types ----------

export interface PlayData {
  possession: Possession;
  playType: "pass" | "run" | "punt" | "coverage_sack";
  yards: number;
  sackType?: SackType;
  fumble?: FumbleResult;
  complete?: boolean;
  firstDown?: boolean;
  touchdown?: boolean;
  turnover?: boolean;
  interception?: boolean;
  flagPull?: boolean;
  safety?: boolean;
  passDeflection?: boolean;
  sack?: boolean;
  isPunt?: boolean;
  passer?: string | null;
  receiver?: string | null;
  rusher?: string | null;
  defender?: string | null;
  defender2?: string | null;
  /** Log Snap time (see Play.snapAt). */
  snapAt?: string;
  /** Lost fumble returned: where the recovering team takes over (see Play.returnSpot). */
  returnSpot?: number;
  /** Lost fumble returned for a touchdown (no takeover spot). */
  fumbleReturnTD?: boolean;
  /** A foul during the play (see Play.playPenalty). */
  playPenalty?: PlayPenalty;
}

/**
 * WIAA try options: 1pt (automatic after a TD; pass-only from the 5 in OT),
 * 2pt from the 10, 3pt from the 17.
 */
export type TryPoints = 1 | 2 | 3;

export interface PointAfterData {
  type: TryPoints;
  success: boolean;
  playType?: "pass" | "run";
  passer?: string | null;
  receiver?: string | null;
  rusher?: string | null;
  snapAt?: string;
}

export interface PenaltyData {
  yards: number;
  onOffense: boolean;
  lossOfDown: boolean;
  automaticFirstDown?: boolean;
  penaltyCode?: string;
  penaltyName?: string;
  timing?: PenaltyTiming;
  snapAt?: string;
}

export interface OTConversionData {
  type: TryPoints;
  success: boolean;
  snapAt?: string;
}

// ---------- Helper / DTO types ----------

export interface RosterEntry {
  id: string;
  name: string;
  number: string;
}

/** "#12 Name", or just "Name" for a player without a number yet. */
export function playerLabel(p: { number?: string | null; name: string }): string {
  return p.number ? `#${p.number} ${p.name}` : p.name;
}

/** Roster order: by number, players without a number last, then by name. */
export function comparePlayers(
  a: { number?: string | null; name: string },
  b: { number?: string | null; name: string },
): number {
  const na = a.number ? Number(a.number) : Infinity;
  const nb = b.number ? Number(b.number) : Infinity;
  return (na === nb ? 0 : na < nb ? -1 : 1) || a.name.localeCompare(b.name);
}
