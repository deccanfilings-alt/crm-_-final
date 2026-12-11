// GET /api/workspace/report  (owner only)
//     ?from=YYYY-MM-DD&to=YYYY-MM-DD   India dates, up to 93 days (default: last 7)
//     ?user_id=<uuid>                  one person
//     ?format=csv                      per person per day as CSV
//     ?format=csv&view=sites           per person per site as CSV
// Owners only: Team Leaders and staff get 403, even for their own time
// (RLS on workspace_activity enforces the same from migration 091).
// -> { from, to, people: [{ user_id, name }], days: PersonDay[], sites: SiteTotal[], jobs: JobTotal[] (with labels), truncated }
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { canSeeWorkspaceTime } from "@/lib/auth/roles";
import { todayIST } from "@/lib/dates";
import { DATE_RE, UUID_RE } from "@/lib/jobs/api";
import { workspaceDbError } from "@/lib/workspace/http";
import { jobTotals, personDays, personDaysCsv, siteTotals, siteTotalsCsv, totalsBy, type ReportRow } from "@/lib/workspace/report";

const MAX_DAYS = 93;
const PAGE = 1000;
const MAX_ROWS = 50_000;

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    if (!canSeeWorkspaceTime(ctx.role)) {
      return NextResponse.json({ error: "Only owners can see Workspace time" }, { status: 403 });
    }
    const url = new URL(request.url);

    const to = url.searchParams.get("to") || todayIST();
    const from = url.searchParams.get("from") || addDays(to, -6);
    if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to) {
      return NextResponse.json({ error: "from / to must be YYYY-MM-DD, from on or before to" }, { status: 400 });
    }
    if (addDays(from, MAX_DAYS - 1) < to) {
      return NextResponse.json({ error: `At most ${MAX_DAYS} days at a time` }, { status: 400 });
    }

    const userId = url.searchParams.get("user_id");
    if (userId && !UUID_RE.test(userId)) return NextResponse.json({ error: "Invalid user" }, { status: 400 });

    // India midnight to India midnight.
    const startIso = new Date(`${from}T00:00:00+05:30`).toISOString();
    const endIso = new Date(`${addDays(to, 1)}T00:00:00+05:30`).toISOString();

    const rows: ReportRow[] = [];
    let truncated = false;
    // Click counts arrive with migration 090, task + client with 102; until
    // then read without them.
    const COLS = [
      "user_id, job_id, domain, category, started_at, active_seconds, idle_seconds, clicks, action_item_id, contact_id",
      "user_id, job_id, domain, category, started_at, active_seconds, idle_seconds, clicks",
      "user_id, job_id, domain, category, started_at, active_seconds, idle_seconds",
    ];
    let colIdx = 0;
    let cols = COLS[0];
    for (let offset = 0; ; offset += PAGE) {
      let q = ctx.supabase
        .from("workspace_activity")
        .select(cols)
        .eq("account_id", ctx.accountId)
        .gte("started_at", startIso)
        .lt("started_at", endIso)
        .order("started_at", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (userId) q = q.eq("user_id", userId);
      const { data, error } = await q;
      if (error && colIdx < COLS.length - 1 && (error.code === "42703" || error.code === "PGRST204")) {
        cols = COLS[++colIdx];
        rows.length = 0;
        offset = -PAGE;
        continue;
      }
      if (error) return workspaceDbError(error, "load activity");
      rows.push(...((data ?? []) as unknown as ReportRow[]));
      if (!data || data.length < PAGE) break;
      if (rows.length >= MAX_ROWS) {
        truncated = true;
        break;
      }
    }

    const { data: profiles } = await ctx.supabase
      .from("profiles")
      .select("user_id, full_name")
      .eq("account_id", ctx.accountId);
    const names: Record<string, string> = {};
    for (const p of (profiles ?? []) as Array<{ user_id: string; full_name: string | null }>) {
      names[p.user_id] = p.full_name || "Unnamed";
    }

    const days = personDays(rows);
    if (url.searchParams.get("format") === "csv") {
      const bySite = url.searchParams.get("view") === "sites";
      return new NextResponse(bySite ? siteTotalsCsv(siteTotals(rows), names) : personDaysCsv(days, names), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="workspace-${bySite ? "sites-" : ""}${from}-to-${to}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const totals = jobTotals(rows).slice(0, 200);
    const labels: Record<string, { service_name: string; website_order_id: string; client: string | null }> = {};
    if (totals.length > 0) {
      const { data: jobs } = await ctx.supabase
        .from("jobs")
        .select("id, service_name, website_order_id, contact:contacts(name, company)")
        .eq("account_id", ctx.accountId)
        .in("id", totals.map((t) => t.job_id));
      for (const j of (jobs ?? []) as Array<Record<string, unknown>>) {
        const c = (Array.isArray(j.contact) ? j.contact[0] : j.contact) as { name?: string; company?: string } | null;
        labels[j.id as string] = {
          service_name: j.service_name as string,
          website_order_id: j.website_order_id as string,
          client: c?.company || c?.name || null,
        };
      }
    }

    // Per client and per task (migration 102; the client comes from the job or
    // task when the app didn't pick one).
    const clientTotals = totalsBy(rows, "contact_id").slice(0, 200);
    const taskTotals = totalsBy(rows, "action_item_id").slice(0, 200);
    const clientNames: Record<string, string> = {};
    if (clientTotals.length > 0) {
      const { data } = await ctx.supabase
        .from("contacts")
        .select("id, name, company")
        .eq("account_id", ctx.accountId)
        .in("id", clientTotals.map((c) => c.id));
      for (const c of (data ?? []) as Array<{ id: string; name: string | null; company: string | null }>) {
        clientNames[c.id] = c.company || c.name || "Unnamed";
      }
    }
    const taskLabels: Record<string, { title: string; client: string | null }> = {};
    if (taskTotals.length > 0) {
      const { data } = await ctx.supabase
        .from("action_items")
        .select("id, title, contact:contacts(name, company)")
        .eq("account_id", ctx.accountId)
        .in("id", taskTotals.map((t) => t.id));
      for (const t of (data ?? []) as Array<Record<string, unknown>>) {
        const c = (Array.isArray(t.contact) ? t.contact[0] : t.contact) as { name?: string; company?: string } | null;
        taskLabels[t.id as string] = { title: t.title as string, client: c?.company || c?.name || null };
      }
    }

    const people = [...new Set(days.map((d) => d.user_id))].map((id) => ({ user_id: id, name: names[id] ?? "Unknown" }));
    return NextResponse.json({
      from,
      to,
      can_see_everyone: true,
      people,
      days,
      sites: siteTotals(rows).slice(0, 1000),
      jobs: totals.map((t) => ({ ...t, job: labels[t.job_id] ?? null })),
      clients: clientTotals.map((c) => ({ ...c, name: clientNames[c.id] ?? null })),
      tasks: taskTotals.map((t) => ({ ...t, title: taskLabels[t.id]?.title ?? null, client: taskLabels[t.id]?.client ?? null })),
      truncated,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
