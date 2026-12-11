// GET   /api/jobs/:id   the job, its history and the client's chat (any member)
// PATCH /api/jobs/:id   { stage?, reason?, close_without_ack?, assignee_id?, due_date?, due_reason?, due_note?, notes?, paid? }
//                       (paid: true / false marks a pre-order paid or not paid yet; migration 101,
//                       src/lib/jobs/payment.ts. A linked invoice still decides what shows.)
//                       (close_without_ack: why a job closes with no acknowledgement; Team Leaders+, migration 094)
//                       (moving or clearing a set due date needs due_reason: src/lib/due-change.ts)
//                       (Team Member and up)
//
// Stage rules live in src/lib/jobs/stages.ts: closing needs nothing
// (11 Dec 2026, the acknowledgement step was removed; the job records that
// none was needed), awaiting_client needs a reason.
//
// Every change writes job_events. A stage change also queues the new
// status for the website (integration_outbox, docs/bridge-events.md §12)
// and delivers it right after the response.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import {
  DATE_RE,
  JOB_SELECT,
  MAX_NOTES_LENGTH,
  UUID_RE,
  attachInvoices,
  isMissingColumn,
  jobsDbError,
  recordJobEvents,
  websiteOrderUrl,
  type JobEventInput,
} from "@/lib/jobs/api";
import { NO_ACK_NEEDED, checkStageChange, type JobStage } from "@/lib/jobs/stages";
import { enqueueJobSync, type SyncJob } from "@/lib/bridge/outbox";
import { deliverSoon } from "@/lib/bridge/outbox-runner";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { claimClientIfUnhandled } from "@/lib/contacts/handled-by";
import { actorName, finishJobTasks, notifyJobsAssigned } from "@/lib/jobs/follow-up";
import { canCloseWithoutAck } from "@/lib/auth/roles";
import { needsDueReason, parseDueChange } from "@/lib/due-change";

type Params = { params: Promise<{ id: string }> };

const EVENT_LIMIT = 200;

export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await requireRole("viewer");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

    const { data: job, error } = await ctx.supabase
      .from("jobs")
      .select(JOB_SELECT)
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (error) return jobsDbError(error, "load the job");
    if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

    const [eventsRes, convRes] = await Promise.all([
      ctx.supabase
        .from("job_events")
        .select("id, actor_id, event_type, from_stage, to_stage, details, created_at")
        .eq("job_id", id)
        .order("created_at", { ascending: false })
        .limit(EVENT_LIMIT),
      job.contact_id
        ? ctx.supabase
            .from("conversations")
            .select("id")
            .eq("contact_id", job.contact_id)
            .eq("account_id", ctx.accountId)
            .order("last_message_at", { ascending: false, nullsFirst: false })
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (eventsRes.error) return jobsDbError(eventsRes.error, "load the job history");

    // Names for the people in the history.
    const actorIds = [...new Set((eventsRes.data ?? []).map((e) => e.actor_id).filter(Boolean))] as string[];
    let actors: Record<string, string> = {};
    if (actorIds.length > 0) {
      const { data: people } = await ctx.supabase
        .from("profiles")
        .select("user_id, full_name")
        .in("user_id", actorIds);
      actors = Object.fromEntries((people ?? []).map((p) => [p.user_id, p.full_name]));
    }

    const [withInvoice] = await attachInvoices(ctx.supabase, [job]);
    return NextResponse.json({
      job: { ...withInvoice, website_order_url: websiteOrderUrl(job.website_order_id) },
      events: (eventsRes.data ?? []).map((e) => ({
        ...e,
        actor_name: e.actor_id ? actors[e.actor_id] ?? null : null,
      })),
      conversation_id: convRes.data?.id ?? null,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await requireRole("agent");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });

    const { data: job, error: loadErr } = await ctx.supabase
      .from("jobs")
      .select("id, stage, stage_reason, assignee_id, due_date, notes, ack_file_path")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (loadErr) return jobsDbError(loadErr, "load the job");
    if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

    const update: Record<string, unknown> = {};
    let waived = false;
    const events: JobEventInput[] = [];
    const now = new Date().toISOString();

    // --- stage ---
    if (body.stage !== undefined) {
      const waiving = body.close_without_ack !== undefined && body.close_without_ack !== null;
      if (waiving && !canCloseWithoutAck(ctx.role)) {
        return NextResponse.json({ error: "Viewers can't close a job without an acknowledgement" }, { status: 403 });
      }
      const check = checkStageChange({
        from: job.stage as JobStage,
        to: body.stage,
        hasAcknowledgement: !!job.ack_file_path,
        reason: body.reason,
        closeWithoutAck: body.close_without_ack,
      });
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });
      if (check.ackWaived) {
        waived = true;
        update.ack_waived_reason = check.ackWaived;
        update.ack_waived_by = ctx.userId;
      }
      const to = body.stage as JobStage;
      update.stage = to;
      update.stage_reason = check.reason; // only kept for awaiting_client
      update.closed_at = to === "closed" ? now : null;
      events.push({
        job_id: id,
        event_type: "stage_changed",
        from_stage: job.stage,
        to_stage: to,
        details: check.ackWaived && check.ackWaived !== NO_ACK_NEEDED
          ? { reason: check.ackWaived, without_ack: true }
          : check.reason
            ? { reason: check.reason }
            : {},
      });
    }

    // --- assignee ---
    if (body.assignee_id !== undefined) {
      const next = body.assignee_id === null || body.assignee_id === "" ? null : body.assignee_id;
      if (next !== null && (typeof next !== "string" || !UUID_RE.test(next))) {
        return NextResponse.json({ error: "Invalid assignee" }, { status: 400 });
      }
      if (next !== job.assignee_id) {
        if (next) {
          const { data: member } = await ctx.supabase
            .from("profiles")
            .select("user_id")
            .eq("user_id", next)
            .eq("account_id", ctx.accountId)
            .maybeSingle();
          if (!member) return NextResponse.json({ error: "That person isn't in your team" }, { status: 400 });
        }
        update.assignee_id = next;
        events.push({ job_id: id, event_type: "assigned", details: { from: job.assignee_id, to: next } });
      }
    }

    // --- due date ---
    if (body.due_date !== undefined) {
      const next = body.due_date === null || body.due_date === "" ? null : body.due_date;
      if (next !== null && (typeof next !== "string" || !DATE_RE.test(next))) {
        return NextResponse.json({ error: "Due date must be YYYY-MM-DD" }, { status: 400 });
      }
      if (next !== job.due_date) {
        let why: Record<string, unknown> = {};
        if (needsDueReason(job.due_date, next)) {
          const parsed = parseDueChange(body.due_reason, body.due_note);
          if ("error" in parsed) {
            return NextResponse.json({ error: parsed.error, code: "due_reason_required" }, { status: 400 });
          }
          why = { reason: parsed.reason, note: parsed.note };
        }
        update.due_date = next;
        events.push({ job_id: id, event_type: "due_date_changed", details: { from: job.due_date, to: next, ...why } });
      }
    }

    // --- notes ---
    if (body.notes !== undefined) {
      if (body.notes !== null && typeof body.notes !== "string") {
        return NextResponse.json({ error: "Notes must be text" }, { status: 400 });
      }
      const next = typeof body.notes === "string" ? body.notes.trim().slice(0, MAX_NOTES_LENGTH) || null : null;
      if (next !== job.notes) {
        update.notes = next;
        events.push({ job_id: id, event_type: "notes_updated" });
      }
    }

    // --- payment (pre-orders, migration 101) ---
    if (body.paid !== undefined) {
      if (typeof body.paid !== "boolean") return NextResponse.json({ error: "paid must be true or false" }, { status: 400 });
      update.payment_status = body.paid ? "paid" : "unpaid";
      events.push({ job_id: id, event_type: "payment_changed", details: { paid: body.paid } });
    }

    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
    }

    // Only apply if nobody moved the job meanwhile.
    const { data: updated, error: updErr } = await ctx.supabase
      .from("jobs")
      .update(update)
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .eq("stage", job.stage)
      .select(JOB_SELECT);
    if (updErr) {
      // 094's database guard allows Team Leaders only until 095 is run.
      if (waived && updErr.code === "42501") {
        return NextResponse.json(
          { error: "Team Members can close without an acknowledgement once migration 095 is applied. Ask a Team Leader for now." },
          { status: 503 },
        );
      }
      if (waived && ["42703", "PGRST204"].includes(updErr.code ?? "")) {
        return NextResponse.json(
          { error: "Closing without an acknowledgement isn't set up yet (migration 094)." },
          { status: 503 },
        );
      }
      if (update.payment_status !== undefined && isMissingColumn(updErr)) {
        return NextResponse.json(
          { error: "Paid / not paid isn't set up yet (migration 101)." },
          { status: 503 },
        );
      }
      return jobsDbError(updErr, "update the job");
    }
    if (!updated || updated.length === 0) {
      return NextResponse.json(
        { error: "Someone else just changed this job. Refresh and try again." },
        { status: 409 },
      );
    }

    const evErr = await recordJobEvents(ctx.supabase, ctx.userId, events);
    if (evErr) console.error("[jobs] history write failed:", evErr);

    const saved = updated[0];
    // A new client's first assigned job: that person now handles the client.
    const jobContactId = (saved as { contact_id?: string | null }).contact_id;
    if (typeof update.assignee_id === "string" && jobContactId) {
      await claimClientIfUnhandled(supabaseAdmin(), ctx.accountId, jobContactId, update.assignee_id);
    }
    // Finishing a job finishes its tasks; a new assignee hears about it.
    if (update.stage === "closed" || update.stage === "cancelled") {
      await finishJobTasks(supabaseAdmin(), {
        accountId: ctx.accountId,
        jobIds: [id],
        outcome: update.stage,
        actorId: ctx.userId,
        label: (saved as { service_name?: string }).service_name ?? null,
      });
    }
    if (typeof update.assignee_id === "string" && update.assignee_id !== ctx.userId) {
      const s = saved as { service_name?: string; contact?: { name?: string | null } | null };
      await notifyJobsAssigned(supabaseAdmin(), ctx.accountId, [
        {
          jobId: id,
          assigneeId: update.assignee_id,
          service: s.service_name ?? "a job",
          client: s.contact?.name ?? null,
          actorId: ctx.userId,
          actorName: await actorName(supabaseAdmin(), ctx.userId),
        },
      ]);
    }
    if (update.stage !== undefined) {
      try {
        const queued = await enqueueJobSync(supabaseAdmin(), saved as SyncJob);
        if (queued.queued > 0) deliverSoon();
      } catch (e) {
        console.error("[jobs] could not queue the website update:", e instanceof Error ? e.message : e);
      }
    }
    const [savedWithInvoice] = await attachInvoices(ctx.supabase, [saved]);
    return NextResponse.json({ job: { ...savedWithInvoice, website_order_url: websiteOrderUrl(saved.website_order_id) } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
