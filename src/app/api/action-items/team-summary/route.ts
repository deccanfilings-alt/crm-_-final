// The banner at the top of Team: overdue (and how many are old), waiting for
// review, belonging to people who left, and with nobody on them. Each count
// comes with its tasks so the banner can open the list.
// Rules: src/lib/tasks/team-health.ts.

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { todayIST } from "@/lib/dates";
import { summaryLists, teamSummary, type SummaryList } from "@/lib/tasks/team-health";
import { loadTeamPeople, loadTeamTasks } from "@/lib/tasks/team-health-server";
import { supabaseAdmin } from "@/lib/flows/admin-client";

const LIST_LIMIT = 200;

export async function GET() {
  try {
    // Everyone sees the banner (Team is open to all). RLS shows staff only
    // their own tasks, so read with the service client, limited to the account.
    const ctx = await requireRole("viewer");
    const today = todayIST();
    const db = supabaseAdmin();
    const [tasks, people] = await Promise.all([loadTeamTasks(db, ctx.accountId), loadTeamPeople(db, ctx.accountId)]);
    const members = new Set(people.map((p) => p.user_id));
    const names = new Map(people.map((p) => [p.user_id, p.full_name]));

    const lists: Record<SummaryList, { id: string; title: string; target_date: string; status: string; person: string | null }[]> = {
      overdue: [],
      overdue_old: [],
      review: [],
      left: [],
      unassigned: [],
    };
    const sorted = [...tasks].sort((a, b) => a.target_date.localeCompare(b.target_date));
    for (const t of sorted) {
      for (const k of summaryLists(t, members, today)) {
        if (lists[k].length >= LIST_LIMIT) continue;
        lists[k].push({
          id: t.id,
          title: t.title ?? "",
          target_date: t.target_date,
          status: t.status,
          person: t.assignee_id ? (names.get(t.assignee_id) ?? null) : null,
        });
      }
    }
    return NextResponse.json({ today, summary: teamSummary(tasks, members, today), lists });
  } catch (err) {
    return toErrorResponse(err);
  }
}
