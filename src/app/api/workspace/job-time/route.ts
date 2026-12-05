// GET /api/workspace/job-time?job_id=<uuid>  (owner only)
// Total Workspace time logged on one job, everyone together, and per
// portal. Owners only, like the rest of the tracking (403 otherwise).
// -> { active_seconds, portal_seconds, domains: [{ domain, seconds }] }
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { canSeeWorkspaceTime } from "@/lib/auth/roles";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { UUID_RE } from "@/lib/jobs/api";
import { workspaceDbError } from "@/lib/workspace/http";
import { jobTotals, type ReportRow } from "@/lib/workspace/report";

const PAGE = 1000;

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    if (!canSeeWorkspaceTime(ctx.role)) {
      return NextResponse.json({ error: "Only owners can see Workspace time" }, { status: 403 });
    }
    const jobId = new URL(request.url).searchParams.get("job_id") ?? "";
    if (!UUID_RE.test(jobId)) return NextResponse.json({ error: "Invalid job" }, { status: 400 });

    // The job must be visible to the caller (same account, RLS).
    const { data: job, error: jobErr } = await ctx.supabase
      .from("jobs")
      .select("id")
      .eq("id", jobId)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (jobErr) return workspaceDbError(jobErr, "load the job");
    if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

    const admin = supabaseAdmin();
    const rows: ReportRow[] = [];
    for (let offset = 0; offset < 20 * PAGE; offset += PAGE) {
      const { data, error } = await admin
        .from("workspace_activity")
        .select("user_id, job_id, domain, category, started_at, active_seconds, idle_seconds")
        .eq("account_id", ctx.accountId)
        .eq("job_id", jobId)
        .order("id", { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (error) return workspaceDbError(error, "load time logged");
      rows.push(...((data ?? []) as ReportRow[]));
      if (!data || data.length < PAGE) break;
    }
    const t = jobTotals(rows)[0];
    return NextResponse.json({
      active_seconds: t?.active ?? 0,
      portal_seconds: t?.portal ?? 0,
      domains: t?.domains ?? [],
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
