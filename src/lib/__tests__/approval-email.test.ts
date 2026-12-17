import { describe, expect, it } from "vitest";
import { approvalEmail } from "../approval-email";

const origin = "https://routerunnr.kickingleaves.com";

describe("approval email", () => {
  it("greets by first name and lists the teams with links", () => {
    const e = approvalEmail(
      {
        email: "rr-test-approval@kickingleaves.com",
        full_name: "Sam Q Tester",
        teams: [
          { team_id: "t1", team_name: "Varsity" },
          { team_id: "t2", team_name: "JV" },
        ],
      },
      origin,
    );
    expect(e.to).toEqual(["rr-test-approval@kickingleaves.com"]);
    expect(e.subject).toBe("Your RouteRunnr account is approved");
    expect(e.text).toContain("Hi Sam,");
    expect(e.text).toContain(`${origin}/auth/login`);
    expect(e.text).toContain("You're on Varsity and JV, so you'll see their games");
    expect(e.text).toContain(`JV: ${origin}/teams/t2`);
    expect(e.html).toContain(`<a href="${origin}/teams/t1">Varsity</a>`);
  });

  it("works with no name or teams, and escapes HTML", () => {
    const e = approvalEmail({ email: "rr-test-x@kickingleaves.com", full_name: null, teams: [] }, origin);
    expect(e.text.startsWith("Hi,")).toBe(true);
    expect(e.text).toContain("A coach will add you to your team soon");
    const x = approvalEmail(
      { email: "rr-test-y@kickingleaves.com", full_name: "<b>Al</b>", teams: [{ team_id: "t", team_name: "A & B" }] },
      origin,
    );
    expect(x.html).toContain("A &amp; B");
    expect(x.html).not.toContain("<b>Al</b>");
  });
});
