// GET /api/reports/monthly/tasks?month=YYYY-MM[&format=csv&view=tasks|clients]   (any member)
// The monthly report's detail: every task of the month (due in it, done in
// it, or due before it and still open = carried forward) with client,
// person, result, days late, time spent, date moves and the Audited tick;
// plus one line per client. Maths: src/lib/reports/task-detail.ts.
// Team Leaders and owners see everyone; Team Members see only their own tasks.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { todayIST } from "@/lib/dates";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { monthRange } from "@/lib/reports/monthly";
import { buildDetailRows, clientsCsv, detailCsv, summarizeClients, type DetailTask } from "@/lib/reports/task-detail";

const PAGE = 1000;
const MAX_ROWS = 20_000;
const OPEN = "(todo,in_progress,review)";

const BASE = "id, title, status, priority, target_date, completed_at, assignee_id, contact:contacts(name), job:jobs(service_name), assignee:profiles!action_items_assignee_id_fkey(full_name)";
// Migrations 099 (audited_at) and 100 (time_spent_minutes) may not be run yet.
const SELECTS = [`${BASE}, audited_at, time_spent_minutes`, `${BASE}, audited_at`, BASE];

type PgErr = { code?: string; message: string } | null;
type Page = PromiseLike<{ data: unknown[] | null; error: PgErr }>;

async function readAll<T>(page: (from: number, to: number) => Page): Promise<{ rows: T[]; truncated: boolean; error: PgErr }> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await page(offset, offset + PAGE - 1);
    if (error) return { rows, truncated: false, error };
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return { rows, truncated: false, error: null };
    if (rows.length >= MAX_ROWS) return { rows, truncated: true, error: null };
  }
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

interface RawTask {
  id: string;
  title: string;
  status: string;
  priority: string | null;
  target_date: string | null;
  completed_at: string | null;
  assignee_id: string | null;
  audited_at?: string | null;
  time_spent_minutes?: number | null;
  contact: unknown;
  job: unknown;
  assignee: unknown;
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    const url = new URL(request.url);
    const today = todayIST();
    const month = url.searchParams.get("month") || today.slice(0, 7);
    const range = monthRange(month);
    if (!range) return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });

    const team = hasMinRole(ctx.role, "admin");
    const me = team ? null : ctx.userId;
    const admin = supabaseAdmin();
    const acc = ctx.accountId;

    let tasks: { rows: RawTask[]; truncated: boolean; error: PgErr } = { rows: [], truncated: false, error: null };
    for (const cols of SELECTS) {
      tasks = await readAll<RawTask>((from, to) => {
        let q = admin
          .from("action_items")
          .select(cols)
          .eq("account_id", acc)
          .or(
            `and(target_date.gte.${range.first},target_date.lte.${range.last}),` +
              `and(completed_at.gte.${range.startIso},completed_at.lt.${range.endIso}),` +
              `and(target_date.lt.${range.first},status.in.${OPEN})`,
          );
        if (me) q = q.eq("assignee_id", me);
        return q.order("id", { ascending: true }).range(from, to) as unknown as Page;
      });
      if (!tasks.error || !["42703", "PGRST204"].includes(tasks.error.code ?? "")) break;
    }
    if (tasks.error) throw new Error(tasks.error.message);

    // Due date moves in the month, per task.
    const moves = new Map<string, number>();
    const ev = await readAll<{ action_item_id: string }>((from, to) =>
      admin
        .from("action_item_events")
        .select("action_item_id")
        .eq("account_id", acc)
        .eq("event", "due_changed")
        .gte("created_at", range.startIso)
        .lt("created_at", range.endIso)
        .order("id", { ascending: true })
        .range(from, to) as unknown as Page,
    );
    if (ev.error) console.warn("[reports/tasks] date moves not loaded:", ev.error.message);
    for (const e of ev.rows) moves.set(e.action_item_id, (moves.get(e.action_item_id) ?? 0) + 1);

    const input: DetailTask[] = tasks.rows.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      priority: t.priority,
      target_date: t.target_date,
      completed_at: t.completed_at,
      assignee_id: t.assignee_id,
      person: one(t.assignee as { full_name: string | null })?.full_name || "Unassigned",
      client: one(t.contact as { name: string | null })?.name?.trim() || null,
      service: one(t.job as { service_name: string | null })?.service_name || null,
      time_spent_minutes: typeof t.time_spent_minutes === "number" ? t.time_spent_minutes : null,
      audited: !!t.audited_at,
      moves: moves.get(t.id) ?? 0,
    }));
    const rows = buildDetailRows(input, today);
    const clients = summarizeClients(rows);

    if (url.searchParams.get("format") === "csv") {
      const byClient = url.searchParams.get("view") === "clients";
      return new NextResponse(byClient ? clientsCsv(clients) : detailCsv(rows), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="monthly-${byClient ? "clients" : "tasks"}-${month}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }
    return NextResponse.json(
      { month, team, rows, clients, truncated: tasks.truncated || ev.truncated },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
