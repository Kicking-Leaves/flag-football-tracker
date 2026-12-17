import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAdminAccounts } from "@/lib/admin";
import { sendEmail } from "@/lib/email";
import { approvalEmail } from "@/lib/approval-email";

/**
 * Site admins: email an approved account that it can sign in. The admin
 * check is rr_admin_accounts itself, which refuses anyone else.
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  let body: { userId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  if (typeof body.userId !== "string") return NextResponse.json({ error: "Bad request." }, { status: 400 });

  let accounts;
  try {
    accounts = await getAdminAccounts(supabase);
  } catch {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }
  const account = accounts.find((a) => a.user_id === body.userId);
  if (!account) return NextResponse.json({ error: "No such account." }, { status: 404 });
  if (account.status !== "approved") return NextResponse.json({ error: "That account isn't approved." }, { status: 400 });

  const sent = await sendEmail(approvalEmail(account, request.nextUrl.origin));
  return NextResponse.json({ sent, email: account.email }, { status: sent ? 200 : 502 });
}
