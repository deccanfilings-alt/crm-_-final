// Email sync (docs/email.md): reads the firm mailbox and every mailbox staff
// connected, and keeps client emails on their contacts. Every 5 minutes
// (vercel.json / hPanel cron). One mailbox with a wrong password doesn't
// fail the run: it's reported per mailbox and shown in Settings → My email.
import { NextResponse } from "next/server";

import { verifyCronRequest } from "@/lib/auth/cron-auth";
import { syncInbox } from "@/lib/email/inbox";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { decrypt } from "@/lib/whatsapp/encryption";

export const maxDuration = 150;

async function handle(request: Request) {
  const denied = verifyCronRequest(request);
  if (denied) return denied;
  const result = await syncInbox(supabaseAdmin(), decrypt);
  const saved = result.mailboxes.reduce((n, m) => n + m.folders.reduce((k, f) => k + f.saved, 0), 0);
  if (saved) console.log(`[email-sync] saved ${saved} email(s) from ${result.mailboxes.length} mailbox(es)`);
  const dbDown = result.skipped === "CRM database is not reachable";
  return NextResponse.json(result, { status: dbDown ? 502 : 200 });
}

export async function GET(request: Request) {
  return handle(request);
}
export async function POST(request: Request) {
  return handle(request);
}
