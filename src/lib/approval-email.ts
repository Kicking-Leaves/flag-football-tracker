import { escapeHtml, type Email } from "./email";

/** The "you're approved" email for an account, with the teams it's on. */
export function approvalEmail(
  account: { email: string; full_name: string | null; teams: { team_id: string; team_name: string }[] },
  origin: string,
): Email {
  const first = account.full_name?.trim().split(/\s+/)[0];
  const greeting = first ? `Hi ${first},` : "Hi,";
  const signIn = `${origin}/auth/login`;
  const teams = account.teams.map((t) => ({ name: t.team_name, url: `${origin}/teams/${t.team_id}` }));
  const teamLine =
    teams.length === 0
      ? "A coach will add you to your team soon; it'll show up once they do."
      : `You're on ${listOf(teams.map((t) => t.name))}, so you'll see ${teams.length === 1 ? "its" : "their"} games, stats and film once you sign in.`;

  const text = [
    greeting,
    "",
    "Your RouteRunnr account has been approved. Sign in with the email you registered with:",
    signIn,
    "",
    teamLine,
    ...teams.map((t) => `${t.name}: ${t.url}`),
  ].join("\n");

  const html =
    `<p>${escapeHtml(greeting)}</p>` +
    `<p>Your RouteRunnr account has been approved. <a href="${escapeHtml(signIn)}">Sign in</a> with the email you registered with.</p>` +
    `<p>${escapeHtml(teamLine)}</p>` +
    (teams.length
      ? `<ul>${teams.map((t) => `<li><a href="${escapeHtml(t.url)}">${escapeHtml(t.name)}</a></li>`).join("")}</ul>`
      : "");

  return { to: [account.email], subject: "Your RouteRunnr account is approved", text, html };
}

function listOf(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
