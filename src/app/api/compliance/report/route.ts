// Compliance report (docs/work-assignment.md, "Compliance calendar").
//   GET  Team Leaders and owners: ?month=YYYY-MM (legal due dates in that month,
//        default this month) -> { ready, month, overall, byType, byPerson, last_made }
//   last_made: when the calendar last made a task (any client), so you can see
//   that the nightly run (or "Make tasks now") is working.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { todayIST } from "@/lib/dates";
import { isMissingSchema } from "@/lib/compliance/generate";
import { buildReport, type ReportTask } from "@/lib/compliance/report";

const PAGE = 1000;

function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export async function GET(req: Request) {
  try {
    // Compliance is open to everyone (14 Dec 2026). Its tables only let
    // admins write (and staff only see their own tasks), so use the service
    // client; every query here is limited to ctx.accountId.
    const ctx = await requireRole("viewer");
    const db = supabaseAdmin();
    const today = todayIST();
    const month = new URL(req.url).searchParams.get("month") ?? today.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: "Bad month" }, { status: 400 });
    const from = `${month}-01`;
    const to = monthEnd(month);

    const tasks: ReportTask[] = [];
    for (let start = 0; start < 20000; start += PAGE) {
      const { data, error } = await db
        .from("action_items")
        .select("*")
        .eq("account_id", ctx.accountId)
        .not("compliance_type_id", "is", null)
        .gte("legal_due_date", from)
        .lte("legal_due_date", to)
        .order("id")
        .range(start, start + PAGE - 1);
      if (error) {
        if (isMissingSchema(error)) return NextResponse.json({ ready: false });
        throw error;
      }
      for (const r of data ?? []) {
        tasks.push({
          status: r.status,
          legal_due_date: r.legal_due_date,
          compliance_type_id: r.compliance_type_id,
          assignee_id: r.assignee_id,
          completed_at: r.completed_at,
          filed_on: r.filed_on ?? null,
        });
      }
      if ((data ?? []).length < PAGE) break;
    }

    const { data: last } = await db
      .from("action_items")
      .select("created_at")
      .eq("account_id", ctx.accountId)
      .not("compliance_type_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    return NextResponse.json(
      { ready: true, month, ...buildReport(tasks, today), last_made: last?.created_at ?? null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
