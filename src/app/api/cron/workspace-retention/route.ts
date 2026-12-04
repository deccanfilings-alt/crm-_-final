// Workspace retention (docs/workspace.md §7.5): delete activity older
// than 90 days and pairing codes older than a day. Runs nightly once the
// scheduler is on (CRON_SECRET set; with CRON_JOBS, list "workspace-retention").
import { NextResponse } from "next/server";

import { verifyCronRequest } from "@/lib/auth/cron-auth";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isWorkspaceSchemaMissing } from "@/lib/workspace/tokens";

const RETENTION_DAYS = 90;

async function handle(request: Request) {
  const denied = verifyCronRequest(request);
  if (denied) return denied;

  const admin = supabaseAdmin();
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { count, error } = await admin
    .from("workspace_activity")
    .delete({ count: "exact" })
    .lt("started_at", cutoff);
  if (error) {
    if (isWorkspaceSchemaMissing(error)) return NextResponse.json({ ok: true, skipped: "migration 087 not applied" });
    console.error("[workspace-retention] delete failed:", error.message);
    return NextResponse.json({ ok: false, error: "delete failed" }, { status: 500 });
  }

  const codeCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { error: codeErr } = await admin.from("workspace_pairing_codes").delete().lt("created_at", codeCutoff);
  if (codeErr) console.error("[workspace-retention] pairing-code purge failed:", codeErr.message);

  console.log(`[workspace-retention] deleted ${count ?? 0} activity rows older than ${RETENTION_DAYS} days`);
  return NextResponse.json({ ok: true, deleted: count ?? 0 });
}

export async function GET(request: Request) {
  return handle(request);
}
export async function POST(request: Request) {
  return handle(request);
}
