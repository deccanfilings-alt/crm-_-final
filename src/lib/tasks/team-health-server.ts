// Loads what the team numbers need (src/lib/tasks/team-health.ts): every open
// task, tasks finished since a day, and the people in the account.
// Server only; the caller has already checked the role.

import type { SupabaseClient } from "@supabase/supabase-js";

import type { HealthTask } from "./team-health";

export interface TeamPerson {
  user_id: string;
  full_name: string | null;
  team: string | null;
  account_role: string | null;
}

const PAGE = 1000;
const COLS = "id, title, assignee_id, status, target_date, created_at, completed_at";

async function allPages(query: (from: number, to: number) => PromiseLike<{ data: HealthTask[] | null; error: { message: string } | null }>) {
  const out: HealthTask[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

/** Open tasks plus tasks completed on or after `sinceDay` (YYYY-MM-DD, India time). */
export async function loadTeamTasks(db: SupabaseClient, accountId: string, sinceDay?: string): Promise<HealthTask[]> {
  const open = await allPages((a, b) =>
    db.from("action_items").select(COLS).eq("account_id", accountId).not("status", "in", "(completed,cancelled)").order("id").range(a, b),
  );
  if (!sinceDay) return open;
  // A day starts at 18:30 UTC the evening before in India.
  const since = new Date(Date.parse(`${sinceDay}T00:00:00+05:30`)).toISOString();
  const done = await allPages((a, b) =>
    db.from("action_items").select(COLS).eq("account_id", accountId).eq("status", "completed").gte("completed_at", since).order("id").range(a, b),
  );
  return [...open, ...done];
}

export async function loadTeamPeople(db: SupabaseClient, accountId: string): Promise<TeamPerson[]> {
  const { data, error } = await db.from("profiles").select("user_id, full_name, team, account_role").eq("account_id", accountId);
  if (error) throw new Error(error.message);
  return (data ?? []) as TeamPerson[];
}
