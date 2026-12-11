// POST /api/quotations/:id/start-work   (Team Member and up)
//   Pre-orders (migration 101): start the work before the client pays.
//   One job per quotation line (src/lib/jobs/from-quotation.ts), stored as
//   an offline order "OFF-<quote number>" (-2, -3 for more lines), marked
//   not paid and linked to the quotation. If it's already invoiced, the job
//   links to that invoice too, so payments recorded in Billing show on it.
//   Lines whose service already has a job from this quotation are skipped.
//   Tasks linked to a line join its job.
//   -> { created: Job[], skipped: number }
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { JOB_SELECT, UUID_RE, isMissingColumn, jobsDbError, recordJobEvents } from "@/lib/jobs/api";
import { planQuotationJobs, type QuotationLine } from "@/lib/jobs/from-quotation";
import { offlineOrderId } from "@/lib/jobs/offline";
import { claimClientIfUnhandled, getHandledBy } from "@/lib/contacts/handled-by";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { actorName, notifyJobsAssigned } from "@/lib/jobs/follow-up";

const NOT_SET_UP = "Starting work from a quotation isn't set up yet (migration 101).";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole("agent");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

    const { data: quote, error: qErr } = await ctx.supabase
      .from("quotations")
      .select(
        "id, account_id, quote_number, status, deleted_at, contact_id, converted_invoice_id, items:quotation_items(id, title, service_name, position, line_total, taxable_amount, linked_task_ids)",
      )
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (qErr) return jobsDbError(qErr, "load the quotation");
    if (!quote || quote.deleted_at) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
    if (quote.status === "cancelled") {
      return NextResponse.json({ error: `${quote.quote_number} is cancelled` }, { status: 409 });
    }

    const { data: existing, error: exErr } = await ctx.supabase
      .from("jobs")
      .select("service_name")
      .eq("account_id", ctx.accountId)
      .eq("quotation_id", quote.id);
    if (exErr) {
      if (isMissingColumn(exErr)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
      return jobsDbError(exErr, "check the quotation's jobs");
    }

    const lines = (quote.items ?? []) as QuotationLine[];
    const plan = planQuotationJobs(lines, (existing ?? []).map((j) => j.service_name as string));
    if (plan.length === 0) {
      return NextResponse.json(
        { error: lines.length === 0 ? "This quotation has no services" : "Work has already started on every service in this quotation" },
        { status: 409 },
      );
    }

    const contactId = (quote.contact_id as string | null) ?? null;
    const assigneeId = await getHandledBy(ctx.supabase, ctx.accountId, contactId);
    const created: Record<string, unknown>[] = [];
    let attempt = 1;

    for (const p of plan) {
      const insert = (orderId: string) =>
        ctx.supabase
          .from("jobs")
          .insert({
            account_id: ctx.accountId,
            contact_id: contactId,
            website_order_id: orderId,
            website_item_id: null,
            service_name: p.serviceName,
            assignee_id: assigneeId,
            amount: p.amount,
            payment_status: "unpaid",
            quotation_id: quote.id,
            invoice_id: quote.converted_invoice_id ?? null,
          })
          .select(JOB_SELECT)
          .single();
      let res = await insert(offlineOrderId(quote.quote_number, { attempt })!);
      // OFF-<quote> taken (another line, or typed by hand): -2, -3, …
      while (res.error?.code === "23505" && attempt < 60) {
        attempt++;
        res = await insert(offlineOrderId(quote.quote_number, { attempt })!);
      }
      attempt++;
      if (res.error || !res.data) {
        if (isMissingColumn(res.error)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
        if (created.length === 0) return jobsDbError(res.error, "start the work");
        console.error("[jobs] start-work stopped part way:", res.error);
        break;
      }
      const job = res.data as Record<string, unknown> & { id: string; stage: string };
      created.push(job);

      if (p.taskIds.length > 0) {
        const { error: linkErr } = await supabaseAdmin()
          .from("action_items")
          .update({ job_id: job.id })
          .eq("account_id", ctx.accountId)
          .in("id", p.taskIds)
          .is("job_id", null);
        if (linkErr) console.error("[jobs] quotation tasks not linked:", linkErr.message);
      }
    }

    const evErr = await recordJobEvents(
      ctx.supabase,
      ctx.userId,
      created.map((j) => ({
        job_id: j.id as string,
        event_type: "created",
        to_stage: j.stage as string,
        details: { source: "quotation", quotation: quote.quote_number, unpaid: true },
      })),
    );
    if (evErr) console.error("[jobs] history write failed:", evErr);

    if (contactId && assigneeId) {
      await claimClientIfUnhandled(supabaseAdmin(), ctx.accountId, contactId, assigneeId);
    }
    if (assigneeId && assigneeId !== ctx.userId) {
      const name = await actorName(supabaseAdmin(), ctx.userId);
      await notifyJobsAssigned(
        supabaseAdmin(),
        ctx.accountId,
        created.map((j) => ({
          jobId: j.id as string,
          assigneeId,
          service: j.service_name as string,
          client: (j as { contact?: { name?: string | null } | null }).contact?.name ?? null,
          actorId: ctx.userId,
          actorName: name,
        })),
      );
    }

    return NextResponse.json({ created, skipped: lines.length - plan.length }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
