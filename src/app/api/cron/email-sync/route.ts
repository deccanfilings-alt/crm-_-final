// Email sync (docs/email.md): reads the firm's mailbox over IMAP and keeps
// client emails on their contacts. Every 5 minutes (vercel.json / hPanel cron).
import { NextResponse } from "next/server";

import { verifyCronRequest } from "@/lib/auth/cron-auth";
import { syncInbox } from "@/lib/email/inbox";
import { supabaseAdmin } from "@/lib/flows/admin-client";

export const maxDuration = 120;

async function handle(request: Request) {
  const denied = verifyCronRequest(request);
  if (denied) return denied;
  const result = await syncInbox(supabaseAdmin());
  if (result.ok && !result.skipped) {
    const saved = result.folders.reduce((n, f) => n + f.saved, 0);
    if (saved) console.log(`[email-sync] saved ${saved} email(s)`);
  }
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}

export async function GET(request: Request) {
  return handle(request);
}
export async function POST(request: Request) {
  return handle(request);
}
