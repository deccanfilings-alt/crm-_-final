// GET /api/jobs/:id/tasks   the job's tasks, open and done (any member)
//
// Everyone in the team may see everyone's work (agreed 14 Dec 2026), so the
// tasks are read with the service client, limited to this account and job;
// the job itself is checked with the caller's own client first. Changing a
// task still goes through PATCH /api/action-items/:id and its rules.
// src/lib/jobs/job-tasks.ts.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { UUID_RE, jobsDbError } from "@/lib/jobs/api";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { splitJobTasks, type JobTask } from "@/lib/jobs/job-tasks";
import { todayIST } from "@/lib/dates";

type Params = { params: Promise<{ id: string }> };

const LIMIT = 300;

export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await requireRole("viewer");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

    const { data: job, error: jobErr } = await ctx.supabase
      .from("jobs")
      .select("id")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (jobErr) return jobsDbError(jobErr, "load the job");
    if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

    const { data, error } = await supabaseAdmin()
      .from("action_items")
      .select(
        "id, title, status, priority, target_date, assignee_id, requires_review, completed_at, assignee:profiles!action_items_assignee_id_fkey(full_name)",
      )
      .eq("account_id", ctx.accountId)
      .eq("job_id", id)
      .neq("status", "cancelled")
      .order("target_date", { ascending: true })
      .limit(LIMIT);
    if (error) {
      console.error("[jobs] could not load the job's tasks:", error.message);
      return NextResponse.json({ error: "Could not load the tasks" }, { status: 500 });
    }

    type Row = Omit<JobTask, "assignee_name"> & { assignee?: { full_name?: string | null } | { full_name?: string | null }[] | null };
    const rows: JobTask[] = ((data ?? []) as Row[]).map(({ assignee, ...t }) => {
      const a = Array.isArray(assignee) ? assignee[0] : assignee;
      return { ...t, assignee_name: a?.full_name ?? null };
    });
    return NextResponse.json(splitJobTasks(rows, todayIST()));
  } catch (err) {
    return toErrorResponse(err);
  }
}
