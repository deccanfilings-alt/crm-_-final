// GET /api/action-items/audit?from=YYYY-MM-DD&to=YYYY-MM-DD
// Tasks -> Team -> Audit (Team Leaders and owners).
//   open  every open task in the account (any date), oldest due first
//   done  tasks finished between from and to (India days), newest first
// `audited: false` means migration 099 isn't applied yet: rows come back
// without the Audited tick and the screen says so. Time spent (100) is
// included when the column exists.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ROWS = 1000;
const MAX_RANGE_DAYS = 92;

const BASE = `id, title, description, status, priority, target_date, due_at, completed_at, created_at,
  agent_id, assignee_id, contact_id, job_id, requires_review,
  contact:contacts(id, name), job:jobs(id, service_name),
  assignee:profiles!action_items_assignee_id_fkey(full_name)`;
const AUDIT = `, audited_at, audited_by, auditor:profiles!action_items_audited_by_fkey(full_name)`;
const TIME = `, time_spent_minutes`;

type DbError = { code?: string; message?: string } | null;
const missing = (err: DbError, col: RegExp) => !!err && (err.code === "42703" || err.code === "PGRST200" || col.test(err.message ?? ""));

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const sp = new URL(request.url).searchParams;
    const from = sp.get("from") ?? "";
    const to = sp.get("to") ?? "";
    if (!DAY_RE.test(from) || !DAY_RE.test(to) || from > to) {
      return NextResponse.json({ error: "Pick a valid date range" }, { status: 400 });
    }
    const start = new Date(`${from}T00:00:00+05:30`);
    const end = new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86_400_000);
    if ((end.getTime() - start.getTime()) / 86_400_000 > MAX_RANGE_DAYS) {
      return NextResponse.json({ error: "Pick a range of 3 months or less" }, { status: 400 });
    }

    const load = (cols: string) =>
      Promise.all([
        ctx.supabase
          .from("action_items")
          .select(cols)
          .eq("account_id", ctx.accountId)
          .not("status", "in", '("completed","cancelled")')
          .order("target_date", { ascending: true })
          .limit(MAX_ROWS),
        ctx.supabase
          .from("action_items")
          .select(cols)
          .eq("account_id", ctx.accountId)
          .eq("status", "completed")
          .gte("completed_at", start.toISOString())
          .lt("completed_at", end.toISOString())
          .order("completed_at", { ascending: false })
          .limit(MAX_ROWS),
      ]);

    // Newest first: with 099 + 100, then without time (100), then without the tick (099).
    let audited = true;
    let [open, done] = await load(BASE + AUDIT + TIME);
    if (missing(open.error, /time_spent/i) || missing(done.error, /time_spent/i)) {
      [open, done] = await load(BASE + AUDIT);
    }
    if (missing(open.error, /audited/i) || missing(done.error, /audited/i)) {
      audited = false;
      [open, done] = await load(BASE);
    }
    if (open.error || done.error) {
      return NextResponse.json({ error: "Couldn't load the team's tasks" }, { status: 500 });
    }
    return NextResponse.json({
      audited,
      open: open.data ?? [],
      done: done.data ?? [],
      truncated: (open.data?.length ?? 0) >= MAX_ROWS || (done.data?.length ?? 0) >= MAX_ROWS,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
