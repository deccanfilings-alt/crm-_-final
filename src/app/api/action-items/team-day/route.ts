// GET /api/action-items/team-day?date=YYYY-MM-DD   (Team Leaders and the owner)
// Tasks -> Team -> "Team today": everything for one day in one call.
// -> { date, today, members: [{ user_id, full_name, avatar_url }], tasks: [...] }
//    tasks = still open and due on or before the day (so tasks left from
//    earlier days show without going back day by day) + finished that day.
// Team Leaders don't see the owner (same rule as the rest of Tasks -> Team).
// Grouping and counts: src/lib/tasks/team-day.ts.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { todayIST } from "@/lib/dates";

const FIELDS =
  "id, title, description, status, priority, target_date, due_at, created_at, completed_at, assignee_id, contact:contacts(id, name), job:jobs(id, service_name)";
const LIMIT = 1000;

export async function GET(req: Request) {
  try {
    // Everyone in the account (14 Dec 2026: no fixed team leaders). RLS shows
    // staff only their own tasks, so read with the service client; every
    // query below is limited to this account.
    const ctx = await requireRole("viewer");
    const today = todayIST();
    const date = new URL(req.url).searchParams.get("date") || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
      return NextResponse.json({ error: "Invalid date" }, { status: 400 });
    }
    const start = new Date(`${date}T00:00:00+05:30`);
    const end = new Date(start.getTime() + 86_400_000);
    const db = supabaseAdmin();
    const acc = ctx.accountId;

    const [open, doneAt, doneUndated, people] = await Promise.all([
      db.from("action_items").select(FIELDS).eq("account_id", acc)
        .not("status", "in", '("completed","cancelled")').lte("target_date", date)
        .order("target_date", { ascending: true }).limit(LIMIT),
      db.from("action_items").select(FIELDS).eq("account_id", acc).eq("status", "completed")
        .gte("completed_at", start.toISOString()).lt("completed_at", end.toISOString()).limit(LIMIT),
      // Older tasks finished without a recorded time: counted on their due day.
      db.from("action_items").select(FIELDS).eq("account_id", acc).eq("status", "completed")
        .is("completed_at", null).eq("target_date", date).limit(LIMIT),
      db.from("profiles").select("user_id, full_name, avatar_url, account_role").eq("account_id", acc),
    ]);
    const failed = open.error || doneAt.error || doneUndated.error || people.error;
    if (failed) {
      console.error("[tasks] team day not loaded:", failed.message);
      return NextResponse.json({ error: "Could not load the team's tasks" }, { status: 500 });
    }

    const hidden = new Set(
      (people.data ?? [])
        .filter((p) => p.account_role === "viewer" || (ctx.role !== "owner" && p.account_role === "owner"))
        .map((p) => p.user_id as string),
    );
    const members = (people.data ?? [])
      .filter((p) => !hidden.has(p.user_id as string))
      .map((p) => ({ user_id: p.user_id, full_name: p.full_name, avatar_url: p.avatar_url }));
    const seen = new Set<string>();
    const tasks = [...(open.data ?? []), ...(doneAt.data ?? []), ...(doneUndated.data ?? [])].filter((t) => {
      const id = t.id as string;
      if (seen.has(id) || (t.assignee_id && hidden.has(t.assignee_id as string))) return false;
      seen.add(id);
      return true;
    });

    return NextResponse.json({ date, today, members, tasks, truncated: (open.data ?? []).length >= LIMIT });
  } catch (err) {
    return toErrorResponse(err);
  }
}
