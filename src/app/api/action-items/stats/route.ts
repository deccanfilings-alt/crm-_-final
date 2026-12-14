// Team -> Review -> Numbers: per-person figures for a period.
// Counted in code with the agreed rules (src/lib/tasks/team-health.ts) rather
// than the task_stats database function: born-late tasks are left out of on
// time, and tasks waiting for review aren't counted as overdue.

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { todayIST } from "@/lib/dates";
import { daysBefore, personHealth, type HealthTask } from "@/lib/tasks/team-health";
import { loadTeamPeople, loadTeamTasks } from "@/lib/tasks/team-health-server";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: Request) {
  try {
    const ctx = await requireRole("admin");
    const sp = new URL(req.url).searchParams;
    const today = todayIST();
    const fromRaw = sp.get("from") ?? "";
    const toRaw = sp.get("to") ?? "";
    const from = DAY.test(fromRaw) ? fromRaw : daysBefore(today, 6);
    const to = DAY.test(toRaw) ? toRaw : today;

    const [tasks, people] = await Promise.all([loadTeamTasks(ctx.supabase, ctx.accountId, from), loadTeamPeople(ctx.supabase, ctx.accountId)]);
    const byPerson = new Map<string, HealthTask[]>();
    for (const t of tasks) {
      if (!t.assignee_id) continue;
      if (!byPerson.has(t.assignee_id)) byPerson.set(t.assignee_id, []);
      byPerson.get(t.assignee_id)!.push(t);
    }

    const rows = people.map((p) => {
      const h = personHealth(byPerson.get(p.user_id) ?? [], today, from, to);
      return {
        user_id: p.user_id,
        full_name: p.full_name,
        team: p.team,
        ...h,
        // Older names some screens still read.
        open_tasks: h.open_count,
        overdue_tasks: h.overdue_count,
        due_today: h.due_today_count,
        completed_in_period: h.completed_count,
        oldest_overdue: h.oldest_overdue_date,
      };
    });
    rows.sort((a, b) => b.overdue_count - a.overdue_count || (a.full_name ?? "").localeCompare(b.full_name ?? ""));
    return NextResponse.json(rows);
  } catch (err) {
    return toErrorResponse(err);
  }
}
