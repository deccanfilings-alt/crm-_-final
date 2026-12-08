// GET /api/reports/monthly?month=YYYY-MM[&format=csv]   (any member)
// One line per person for an India month (default: this month):
// tasks due / done / on time / still overdue, due date moves by reason,
// jobs closed / on time / average days to close, and for owners only
// Workspace active and portal hours. Maths: src/lib/reports/monthly.ts.
// Team Leaders and owners see everyone; Team Members see only themselves.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { canSeeWorkspaceTime, hasMinRole } from "@/lib/auth/roles";
import { todayIST } from "@/lib/dates";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  buildMonthlyReport,
  monthRange,
  monthlyCsv,
  type JobEventRow,
  type JobRow,
  type TaskEventRow,
  type TaskRow,
  type WorkspaceRow,
} from "@/lib/reports/monthly";

const PAGE = 1000;
const MAX_ROWS = 100_000;

type Page = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

/** Reads every page of a query (capped); `truncated` when the cap was hit. */
async function readAll<T>(page: (from: number, to: number) => Page): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await page(offset, offset + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return { rows, truncated: false };
    if (rows.length >= MAX_ROWS) return { rows, truncated: true };
  }
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    const url = new URL(request.url);
    const today = todayIST();
    const month = url.searchParams.get("month") || today.slice(0, 7);
    const range = monthRange(month);
    if (!range) return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });

    const team = hasMinRole(ctx.role, "admin");
    const withWorkspace = canSeeWorkspaceTime(ctx.role);
    const me = team ? null : ctx.userId;
    const admin = supabaseAdmin();
    const acc = ctx.accountId;

    let peopleQ = admin.from("profiles").select("user_id, full_name").eq("account_id", acc);
    if (me) peopleQ = peopleQ.eq("user_id", me);
    const { data: profiles, error: pErr } = await peopleQ;
    if (pErr) throw new Error(pErr.message);
    const people = ((profiles ?? []) as Array<{ user_id: string; full_name: string | null }>).map((p) => ({
      user_id: p.user_id,
      name: p.full_name || "Unnamed",
    }));

    const [tasks, taskEvents, jobs, jobEvents, workspace] = await Promise.all([
      readAll<TaskRow>((from, to) => {
        let q = admin
          .from("action_items")
          .select("assignee_id, status, target_date, completed_at")
          .eq("account_id", acc)
          .or(
            `and(target_date.gte.${range.first},target_date.lte.${range.last}),` +
              `and(completed_at.gte.${range.startIso},completed_at.lt.${range.endIso})`,
          );
        if (me) q = q.eq("assignee_id", me);
        return q.order("id", { ascending: true }).range(from, to);
      }),
      readAll<{ event: string; from_value: string | null; to_value: string | null; created_at: string; item: unknown }>(
        (from, to) => {
          let q = admin
            .from("action_item_events")
            .select("event, from_value, to_value, created_at, item:action_items!inner(assignee_id)")
            .eq("account_id", acc)
            .in("event", ["due_changed", "due_reason"])
            .gte("created_at", range.startIso)
            .lt("created_at", range.endIso);
          if (me) q = q.eq("item.assignee_id", me);
          return q.order("id", { ascending: true }).range(from, to);
        },
      ),
      readAll<JobRow>((from, to) => {
        let q = admin
          .from("jobs")
          .select("assignee_id, created_at, closed_at, due_date")
          .eq("account_id", acc)
          .gte("closed_at", range.startIso)
          .lt("closed_at", range.endIso);
        if (me) q = q.eq("assignee_id", me);
        return q.order("id", { ascending: true }).range(from, to);
      }),
      readAll<{ details: JobEventRow["details"]; created_at: string; job: unknown }>((from, to) => {
        let q = admin
          .from("job_events")
          .select("details, created_at, job:jobs!inner(assignee_id, account_id)")
          .eq("event_type", "due_date_changed")
          .eq("job.account_id", acc)
          .gte("created_at", range.startIso)
          .lt("created_at", range.endIso);
        if (me) q = q.eq("job.assignee_id", me);
        return q.order("id", { ascending: true }).range(from, to);
      }),
      // Workspace time: owners only, read as the owner (RLS, migration 091).
      withWorkspace
        ? readAll<WorkspaceRow>((from, to) =>
            ctx.supabase
              .from("workspace_activity")
              .select("user_id, category, active_seconds")
              .eq("account_id", acc)
              .gte("started_at", range.startIso)
              .lt("started_at", range.endIso)
              .order("id", { ascending: true })
              .range(from, to),
          )
        : Promise.resolve(undefined),
    ]);

    const rows = buildMonthlyReport({
      range,
      today,
      people,
      tasks: tasks.rows,
      taskEvents: taskEvents.rows.map(
        (e): TaskEventRow => ({ ...e, assignee_id: one(e.item as { assignee_id: string | null })?.assignee_id ?? null }),
      ),
      jobs: jobs.rows,
      jobEvents: jobEvents.rows.map(
        (e): JobEventRow => ({ ...e, assignee_id: one(e.job as { assignee_id: string | null })?.assignee_id ?? null }),
      ),
      workspace: workspace?.rows,
    });
    const truncated = [tasks, taskEvents, jobs, jobEvents, workspace].some((r) => r?.truncated);

    if (url.searchParams.get("format") === "csv") {
      return new NextResponse(monthlyCsv(month, rows), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="monthly-report-${month}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }
    return NextResponse.json(
      { month, first: range.first, last: range.last, team, workspace: withWorkspace, rows, truncated },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
