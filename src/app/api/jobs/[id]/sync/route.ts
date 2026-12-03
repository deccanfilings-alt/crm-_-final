// POST /api/jobs/:id/sync   (Team Member and up)
// Retry sending this job to the website: failed updates go back in the
// queue (same event_id) and anything not yet sent is queued, then
// delivered right away.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { SYNC_JOB_COLUMNS, retryJobSync, type SyncJob } from "@/lib/bridge/outbox";
import { deliverSoon } from "@/lib/bridge/outbox-runner";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { UUID_RE, jobsDbError } from "@/lib/jobs/api";

type Params = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Params) {
  try {
    const ctx = await requireRole("agent");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

    const { data: job, error } = await ctx.supabase
      .from("jobs")
      .select(SYNC_JOB_COLUMNS)
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (error) return jobsDbError(error, "load the job");
    if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

    const out = await retryJobSync(supabaseAdmin(), job as unknown as SyncJob);
    if (out.skipped === "not_configured") {
      return NextResponse.json({ error: "The website connection isn't set up yet" }, { status: 503 });
    }
    if (out.skipped === "not_a_website_item") {
      return NextResponse.json({ error: "This job isn't linked to a website order item" }, { status: 400 });
    }
    if (out.requeued + out.queued > 0) deliverSoon();
    return NextResponse.json({ ok: true, ...out });
  } catch (err) {
    return toErrorResponse(err);
  }
}
