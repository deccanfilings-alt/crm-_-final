// POST /api/jobs/:id/acknowledgement   (Team Member and up)
//   multipart: file (PDF / JPG / PNG, <= 10 MB), ack_number?,
//              close ("false" to only attach it; default closes the job)
//   Stores the file in the private job-acknowledgements bucket and, by
//   default, moves the job to closed in the same step. Queues the file for
//   the website first, then the "completed" status (docs/bridge-events.md
//   §12.6), and delivers them right after the response.
//
// GET  /api/jobs/:id/acknowledgement   (any member)
//   Redirects to a signed URL (valid about an hour) for the file.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { finishJobTasks } from "@/lib/jobs/follow-up";
import { ACK_BUCKET, ackObjectPath, checkAckFile, cleanAckNumber } from "@/lib/jobs/acknowledgement";
import { JOB_SELECT, UUID_RE, jobsDbError, recordJobEvents, websiteOrderUrl, type JobEventInput } from "@/lib/jobs/api";
import { checkStageChange, type JobStage } from "@/lib/jobs/stages";
import { enqueueJobSync, type SyncJob } from "@/lib/bridge/outbox";
import { deliverSoon } from "@/lib/bridge/outbox-runner";

type Params = { params: Promise<{ id: string }> };

const SIGNED_URL_TTL_SECONDS = 60 * 60;

export async function POST(request: Request, { params }: Params) {
  try {
    const ctx = await requireRole("agent");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

    const form = await request.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "Send the file as form data" }, { status: 400 });
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Attach the acknowledgement file" }, { status: 400 });

    const fileCheck = checkAckFile(file);
    if (!fileCheck.ok) return NextResponse.json({ error: fileCheck.error }, { status: 400 });
    const ackNumber = cleanAckNumber(form.get("ack_number") ?? undefined);
    if (!ackNumber.ok) return NextResponse.json({ error: ackNumber.error }, { status: 400 });
    const close = form.get("close") !== "false";

    const { data: job, error: loadErr } = await ctx.supabase
      .from("jobs")
      .select("id, stage, ack_file_path")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (loadErr) return jobsDbError(loadErr, "load the job");
    if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

    const closing = close && job.stage !== "closed";
    if (closing) {
      const check = checkStageChange({ from: job.stage as JobStage, to: "closed", hasAcknowledgement: true });
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });
    }

    // Upload as the signed-in user: storage RLS checks the account folder
    // and the uploader's role.
    const path = ackObjectPath(ctx.accountId, id, fileCheck.ext);
    const { error: upErr } = await ctx.supabase.storage.from(ACK_BUCKET).upload(path, file, {
      contentType: file.type,
      upsert: false,
    });
    if (upErr) {
      console.error("[jobs] acknowledgement upload failed:", upErr.message);
      return NextResponse.json({ error: "Could not upload the acknowledgement" }, { status: 500 });
    }

    const now = new Date().toISOString();
    const update: Record<string, unknown> = { ack_file_path: path, ack_number: ackNumber.value };
    if (closing) {
      update.stage = "closed";
      update.stage_reason = null;
      update.closed_at = now;
    }

    const { data: updated, error: updErr } = await ctx.supabase
      .from("jobs")
      .update(update)
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .eq("stage", job.stage)
      .select(JOB_SELECT);

    if (updErr || !updated || updated.length === 0) {
      // Don't leave an orphaned file behind. Users can't delete from this
      // bucket (it's a record), so clean up with the service role.
      await supabaseAdmin().storage.from(ACK_BUCKET).remove([path]).catch(() => undefined);
      if (updErr) return jobsDbError(updErr, "save the acknowledgement");
      return NextResponse.json(
        { error: "Someone else just changed this job. Refresh and try again." },
        { status: 409 },
      );
    }

    const events: JobEventInput[] = [
      {
        job_id: id,
        event_type: "acknowledgement_uploaded",
        details: { ack_number: ackNumber.value, replaced: !!job.ack_file_path },
      },
    ];
    if (closing) {
      events.push({ job_id: id, event_type: "stage_changed", from_stage: job.stage, to_stage: "closed" });
    }
    const evErr = await recordJobEvents(ctx.supabase, ctx.userId, events);
    if (evErr) console.error("[jobs] history write failed:", evErr);

    const saved = updated[0];
    if (closing) {
      await finishJobTasks(supabaseAdmin(), {
        accountId: ctx.accountId,
        jobIds: [id],
        outcome: "closed",
        actorId: ctx.userId,
        label: (saved as { service_name?: string }).service_name ?? null,
      });
    }
    try {
      const queued = await enqueueJobSync(supabaseAdmin(), saved as SyncJob, { acknowledgement: true });
      if (queued.queued > 0) deliverSoon();
    } catch (e) {
      console.error("[jobs] could not queue the website update:", e instanceof Error ? e.message : e);
    }
    return NextResponse.json({ job: { ...saved, website_order_url: websiteOrderUrl(saved.website_order_id) } });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await requireRole("viewer");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

    const { data: job, error } = await ctx.supabase
      .from("jobs")
      .select("ack_file_path")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (error) return jobsDbError(error, "load the job");
    if (!job?.ack_file_path) return NextResponse.json({ error: "No acknowledgement on file" }, { status: 404 });

    const { data, error: signErr } = await ctx.supabase.storage
      .from(ACK_BUCKET)
      .createSignedUrl(job.ack_file_path, SIGNED_URL_TTL_SECONDS);
    if (signErr || !data?.signedUrl) {
      return NextResponse.json({ error: "Could not open the acknowledgement" }, { status: 404 });
    }
    const res = NextResponse.redirect(data.signedUrl, 302);
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  } catch (err) {
    return toErrorResponse(err);
  }
}
