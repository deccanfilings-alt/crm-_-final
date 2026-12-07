// GET /api/to-assign  (any member)
// The front office's list: work nobody has been given yet.
// -> {
//      jobs:    open jobs with no assignee (oldest first), with the client,
//      clients: new clients (ads / referral / website / walk-in / other) that
//               nobody handles yet, newest first, last 90 days,
//      clients_available: false until migration 092 is applied
//    }
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { NEW_CLIENT_SOURCES } from "@/lib/contacts/handled-by";
import { jobsDbError } from "@/lib/jobs/api";
import { FINISHED_STAGES } from "@/lib/jobs/stages";

const LIMIT = 300;

export async function GET() {
  try {
    const ctx = await requireRole("viewer");

    const { data: jobs, error } = await ctx.supabase
      .from("jobs")
      .select("id, service_name, website_order_id, website_item_id, stage, due_date, created_at, contact:contacts(id, name, phone, company)")
      .eq("account_id", ctx.accountId)
      .is("assignee_id", null)
      .not("stage", "in", `(${FINISHED_STAGES.join(",")})`)
      .order("created_at", { ascending: true })
      .limit(LIMIT);
    if (error) return jobsDbError(error, "load jobs to assign");

    const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const { data: clients, error: cErr } = await ctx.supabase
      .from("contacts")
      .select("id, name, phone, company, source, referred_by, created_at")
      .eq("account_id", ctx.accountId)
      .is("handled_by", null)
      .in("source", NEW_CLIENT_SOURCES as unknown as string[])
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(LIMIT);
    // Before migration 092 the columns don't exist: show jobs only.
    const clientsAvailable = !cErr;
    if (cErr && !["42703", "PGRST204"].includes(cErr.code ?? "")) {
      console.error("[to-assign] clients:", cErr.message);
    }

    return NextResponse.json(
      { jobs: jobs ?? [], clients: clientsAvailable ? clients ?? [] : [], clients_available: clientsAvailable },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
