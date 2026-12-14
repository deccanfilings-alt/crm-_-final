// How far each filing period has got (docs/work-assignment.md, "Compliance calendar").
//   GET  Team Leaders and owners: ?from=&to= (legal due dates, default 45 days back
//        to 75 days ahead) -> { ready, periods: [{ type_id, period, total, done, open }] }
//        from the tasks the calendar made.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { todayIST } from "@/lib/dates";
import { addDays } from "@/lib/compliance/schedule";
import { isMissingSchema } from "@/lib/compliance/generate";
import { isDate } from "@/lib/compliance/input";

const PAGE = 1000;
const MAX_ROWS = 20000;

export async function GET(req: Request) {
  try {
    // Compliance is open to everyone (14 Dec 2026). Its tables only let
    // admins write (and staff only see their own tasks), so use the service
    // client; every query here is limited to ctx.accountId.
    const ctx = await requireRole("viewer");
    const db = supabaseAdmin();
    const sp = new URL(req.url).searchParams;
    const today = todayIST();
    const from = sp.get("from") ?? addDays(today, -45);
    const to = sp.get("to") ?? addDays(today, 75);
    if (!isDate(from) || !isDate(to) || from > to) return NextResponse.json({ error: "Bad dates" }, { status: 400 });

    const by = new Map<string, { type_id: string; period: string; total: number; done: number; open: number }>();
    for (let start = 0; start < MAX_ROWS; start += PAGE) {
      const { data, error } = await db
        .from("action_items")
        .select("id, compliance_type_id, compliance_period, status")
        .eq("account_id", ctx.accountId)
        .not("compliance_type_id", "is", null)
        .gte("legal_due_date", from)
        .lte("legal_due_date", to)
        .order("id")
        .range(start, start + PAGE - 1);
      if (error) {
        if (isMissingSchema(error)) return NextResponse.json({ ready: false, periods: [] });
        throw error;
      }
      for (const r of data ?? []) {
        if (r.status === "cancelled") continue;
        const key = `${r.compliance_type_id}|${r.compliance_period}`;
        let p = by.get(key);
        if (!p) by.set(key, (p = { type_id: r.compliance_type_id as string, period: r.compliance_period as string, total: 0, done: 0, open: 0 }));
        p.total += 1;
        if (r.status === "completed") p.done += 1;
        else p.open += 1;
      }
      if ((data ?? []).length < PAGE) break;
    }
    return NextResponse.json({ ready: true, periods: [...by.values()] });
  } catch (err) {
    return toErrorResponse(err);
  }
}
