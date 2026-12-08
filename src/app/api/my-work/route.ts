// GET /api/my-work  (any signed-in member)
// Everything that needs the signed-in person now:
//   tasks.overdue / tasks.today   open tasks assigned to them, due before or on today (IST)
//   jobs                          their open jobs (not closed or cancelled), overdue first
//   chats                         chats assigned to them where the client wrote last
//   new_clients                   clients handed to them in the last 7 days (still theirs)
// Each list is capped; *_total gives the full count when it's bigger.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { todayIST } from "@/lib/dates";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { chatNeedsReply, sortJobs, splitTasks } from "@/lib/my-work/summary";

const CAP = 50;

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    const me = ctx.userId;
    const today = todayIST();

    const [tasksRes, jobsRes, chatsRes] = await Promise.all([
      ctx.supabase
        .from("action_items")
        .select("id, title, status, priority, target_date, due_at, contact:contacts(id, name)")
        .eq("account_id", ctx.accountId)
        .eq("assignee_id", me)
        .not("status", "in", '("completed","cancelled")')
        .lte("target_date", today)
        .order("target_date", { ascending: true })
        .limit(500),
      ctx.supabase
        .from("jobs")
        .select("id, service_name, stage, due_date, created_at, website_order_id, contact:contacts(id, name)")
        .eq("account_id", ctx.accountId)
        .eq("assignee_id", me)
        .not("stage", "in", '("closed","cancelled")')
        .limit(500),
      ctx.supabase
        .from("conversations")
        .select("id, status, last_customer_message_at, last_agent_message_at, last_message_text, contact:contacts(id, name, phone)")
        .eq("account_id", ctx.accountId)
        .eq("assigned_agent_id", me)
        .in("status", ["open", "pending"])
        .limit(500),
    ]);
    for (const r of [tasksRes, jobsRes, chatsRes]) if (r.error) throw r.error;

    const tasks = splitTasks(tasksRes.data ?? [], today);
    const jobs = sortJobs(jobsRes.data ?? []);
    const chats = (chatsRes.data ?? [])
      .filter(chatNeedsReply)
      .sort((a, b) => (a.last_customer_message_at ?? "").localeCompare(b.last_customer_message_at ?? ""));

    // Clients handed to me in the last 7 days, from the Handled by log
    // (migration 093; Team Members can't read the log, so the server does).
    let newClients: Array<{ id: string; name: string | null; phone: string | null; since: string }> = [];
    const admin = supabaseAdmin();
    const since = new Date(Date.now() - 7 * 864e5).toISOString();
    const { data: changes, error: logErr } = await admin
      .from("contact_handler_changes")
      .select("contact_id, changed_at")
      .eq("account_id", ctx.accountId)
      .eq("new_handled_by", me)
      .neq("source", "undo")
      .gte("changed_at", since)
      .order("changed_at", { ascending: false })
      .limit(500);
    if (!logErr && changes && changes.length > 0) {
      const latest = new Map<string, string>();
      for (const c of changes) if (!latest.has(c.contact_id)) latest.set(c.contact_id, c.changed_at);
      const ids = [...latest.keys()];
      const { data: contacts } = await admin
        .from("contacts")
        .select("id, name, phone, handled_by")
        .eq("account_id", ctx.accountId)
        .in("id", ids.slice(0, 200));
      newClients = (contacts ?? [])
        .filter((c) => c.handled_by === me)
        .map((c) => ({ id: c.id, name: c.name, phone: c.phone, since: latest.get(c.id)! }))
        .sort((a, b) => b.since.localeCompare(a.since));
    }

    return NextResponse.json(
      {
        today,
        tasks: { overdue: tasks.overdue.slice(0, CAP), today: tasks.today.slice(0, CAP), overdue_total: tasks.overdue.length, today_total: tasks.today.length },
        jobs: jobs.slice(0, CAP),
        jobs_total: jobs.length,
        chats: chats.slice(0, CAP),
        chats_total: chats.length,
        new_clients: newClients.slice(0, CAP),
        new_clients_total: newClients.length,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
