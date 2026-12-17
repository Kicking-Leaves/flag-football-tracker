import Link from "next/link";
import { resultLine, type GameHighlights } from "@/lib/highlights";
import { shortDate } from "@/lib/nav";

/**
 * A team's live game, next game and last result as links: under each team
 * on Home, and at the top of the team page.
 */
export default function GameHighlightsRow({
  teamId,
  highlights,
  canScore,
  className = "",
}: {
  teamId: string;
  highlights: GameHighlights;
  /** Scorers go to the scoring screen for a live game; everyone else to its stats. */
  canScore: boolean;
  className?: string;
}) {
  const { live, next, last } = highlights;
  if (live.length === 0 && !next && !last) return null;
  const game = (id: string) => `/teams/${teamId}/games/${id}`;
  const pill = "rounded-full px-3 py-1.5 text-sm font-semibold shadow-sm";
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {live.map((g) => (
        <Link
          key={g.id}
          href={canScore ? game(g.id) : `${game(g.id)}/stats`}
          className={`${pill} bg-red-600 text-white`}
        >
          <span className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-white align-middle" aria-hidden />
          Live now: vs {g.opponent_name} · {g.game_data?.score?.team ?? 0}-{g.game_data?.score?.opponent ?? 0}
          {canScore ? " · Score ▸" : " ›"}
        </Link>
      ))}
      {next && (
        <Link href={game(next.id)} className={`${pill} bg-white text-gray-700 ring-1 ring-gray-200`}>
          Next: vs {next.opponent_name} · {shortDate(next.game_date)}
        </Link>
      )}
      {last && (
        <Link href={`${game(last.id)}/stats`} className={`${pill} bg-white text-gray-700 ring-1 ring-gray-200`}>
          Last: {resultLine(last)} vs {last.opponent_name}
        </Link>
      )}
    </div>
  );
}
