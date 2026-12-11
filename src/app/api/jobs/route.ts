// GET  /api/jobs   list the account's jobs (any member)
//      ?stage=<stage>  ?assignee=<user id>|me|none  ?service=<text>
//      ?overdue=1      ?include_finished=1 (closed/cancelled hidden by default)
//      ?payment=owed|not_paid|invoiced|paid  (src/lib/jobs/payment.ts)
// POST /api/jobs   create a job by hand (Team Member and up)
//      { service_name, website_order_id, website_item_id?, contact_id?,
//        offline?: true, offline_ref?  (offline order: no website order id;
//        stored as OFF-<ref> or a made-up OFF-<yymmdd>-<code>, src/lib/jobs/offline.ts)
//        assignee_id?, due_date?, amount?, notes?,
//        paid?: false  (pre-order: work starts before payment; migration 101)
//        task_id?      (make this task a job: the task joins the job, and
//                       its client and assignee are the defaults) }
//
// Website-created jobs arrive through the bridge (phase 2); this POST
// is for jobs entered by staff.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { todayIST } from "@/lib/dates";
import {
  DATE_RE,
  JOB_SELECT,
  MAX_NOTES_LENGTH,
  UUID_RE,
  attachInvoices,
  escapeLike,
  isMissingColumn,
  jobsDbError,
  recordJobEvents,
  websiteOrderUrl,
} from "@/lib/jobs/api";
import { FINISHED_STAGES, isJobStage } from "@/lib/jobs/stages";
import { claimClientIfUnhandled, getHandledBy } from "@/lib/contacts/handled-by";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { actorName, notifyJobsAssigned } from "@/lib/jobs/follow-up";
import { normalizeOrderRef } from "@/lib/orders/order-task-match";
import { offlineOrderId } from "@/lib/jobs/offline";
import { isPaymentFilter, jobPayment, matchesPaymentFilter } from "@/lib/jobs/payment";

const LIST_LIMIT = 500;

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    const url = new URL(request.url);
    const stage = url.searchParams.get("stage");
    const assignee = url.searchParams.get("assignee");
    const service = url.searchParams.get("service")?.trim().slice(0, 100);
    const overdue = url.searchParams.get("overdue") === "1";
    const includeFinished = url.searchParams.get("include_finished") === "1";
    const payment = url.searchParams.get("payment");
    if (payment && !isPaymentFilter(payment)) {
      return NextResponse.json({ error: "Unknown payment filter" }, { status: 400 });
    }

    let query = ctx.supabase
      .from("jobs")
      .select(JOB_SELECT)
      .eq("account_id", ctx.accountId)
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT);

    if (stage) {
      if (!isJobStage(stage)) return NextResponse.json({ error: "Unknown stage" }, { status: 400 });
      query = query.eq("stage", stage);
    } else if (!includeFinished) {
      query = query.not("stage", "in", `(${FINISHED_STAGES.join(",")})`);
    }

    if (assignee === "me") query = query.eq("assignee_id", ctx.userId);
    else if (assignee === "none") query = query.is("assignee_id", null);
    else if (assignee) {
      if (!UUID_RE.test(assignee)) return NextResponse.json({ error: "Invalid assignee" }, { status: 400 });
      query = query.eq("assignee_id", assignee);
    }

    if (service) query = query.ilike("service_name", `%${escapeLike(service)}%`);

    if (overdue) {
      query = query
        .lt("due_date", todayIST())
        .not("stage", "in", `(${FINISHED_STAGES.join(",")})`);
    }

    const { data, error } = await query;
    if (error) return jobsDbError(error, "load jobs");

    const rows = data ?? [];
    const withInvoices = await attachInvoices(ctx.supabase, rows);
    const jobs = withInvoices
      .filter((j) => !payment || !isPaymentFilter(payment) || matchesPaymentFilter(jobPayment(j), payment))
      .map((j) => ({ ...j, website_order_url: websiteOrderUrl(j.website_order_id) }));
    return NextResponse.json({ jobs, truncated: rows.length === LIST_LIMIT });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("agent");
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });

    const serviceName = typeof body.service_name === "string" ? body.service_name.trim() : "";
    if (!serviceName || serviceName.length > 200) {
      return NextResponse.json({ error: "Service name is required (up to 200 characters)" }, { status: 400 });
    }

    // Offline orders (office, phone, walk-in): "OFF-<receipt>" or a made-up
    // reference; no item id, so they never sync to the website.
    const offline = body.offline === true;
    const orderFor = (attempt: number) => offlineOrderId(body.offline_ref, { attempt });
    const orderId = offline ? orderFor(1) : normalizeOrderRef(body.website_order_id);
    if (!orderId) {
      return NextResponse.json(
        { error: offline ? "The receipt / reference can only use letters, numbers and - . / :" : "Website order id is required (short letters/numbers)" },
        { status: 400 },
      );
    }

    let itemId: number | null = null;
    if (!offline && body.website_item_id !== undefined && body.website_item_id !== null && body.website_item_id !== "") {
      const n = Number(body.website_item_id);
      if (!Number.isInteger(n) || n < 1) {
        return NextResponse.json({ error: "Order item id must be a whole number" }, { status: 400 });
      }
      itemId = n;
    }

    const optionalUuid = (v: unknown, label: string) => {
      if (v === undefined || v === null || v === "") return { ok: true as const, value: null };
      if (typeof v === "string" && UUID_RE.test(v)) return { ok: true as const, value: v };
      return { ok: false as const, error: `Invalid ${label}` };
    };
    const contact = optionalUuid(body.contact_id, "client");
    if (!contact.ok) return NextResponse.json({ error: contact.error }, { status: 400 });
    const assignee = optionalUuid(body.assignee_id, "assignee");
    if (!assignee.ok) return NextResponse.json({ error: assignee.error }, { status: 400 });
    const taskRef = optionalUuid(body.task_id, "task");
    if (!taskRef.ok) return NextResponse.json({ error: taskRef.error }, { status: 400 });
    if (body.paid !== undefined && typeof body.paid !== "boolean") {
      return NextResponse.json({ error: "paid must be true or false" }, { status: 400 });
    }
    const unpaid = body.paid === false;

    // "Make this a job": the task must be this account's and not in a job yet.
    // Its client and assignee are used when none were picked.
    if (taskRef.value) {
      const { data: task, error: taskErr } = await ctx.supabase
        .from("action_items")
        .select("id, job_id, contact_id, assignee_id")
        .eq("id", taskRef.value)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (taskErr) return jobsDbError(taskErr, "check the task");
      if (!task) return NextResponse.json({ error: "Task not found" }, { status: 400 });
      if (task.job_id) return NextResponse.json({ error: "This task is already part of a job" }, { status: 409 });
      if (!contact.value && task.contact_id) contact.value = task.contact_id;
      if (!assignee.value && task.assignee_id) assignee.value = task.assignee_id;
    }

    let dueDate: string | null = null;
    if (body.due_date) {
      if (typeof body.due_date !== "string" || !DATE_RE.test(body.due_date)) {
        return NextResponse.json({ error: "Due date must be YYYY-MM-DD" }, { status: 400 });
      }
      dueDate = body.due_date;
    }

    let amount: number | null = null;
    if (body.amount !== undefined && body.amount !== null && body.amount !== "") {
      const n = Number(body.amount);
      if (!Number.isFinite(n) || n < 0 || n > 9_999_999_999) {
        return NextResponse.json({ error: "Amount must be a positive number" }, { status: 400 });
      }
      amount = Math.round(n * 100) / 100;
    }

    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, MAX_NOTES_LENGTH) || null : null;

    // The client must belong to this account (RLS on contacts makes
    // other accounts' rows invisible, so a foreign id reads as missing).
    if (contact.value) {
      const { data: c, error } = await ctx.supabase
        .from("contacts")
        .select("id")
        .eq("id", contact.value)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (error) return jobsDbError(error, "check the client");
      if (!c) return NextResponse.json({ error: "Client not found" }, { status: 400 });
    }

    // Nobody picked: the person who handles the client gets it.
    const assigneeId = assignee.value ?? (await getHandledBy(ctx.supabase, ctx.accountId, contact.value));

    // Before migration 101 there is no payment_status column: a pre-order
    // can't be stored, so say so rather than silently saving it as paid.
    const insert = (website_order_id: string) =>
      ctx.supabase
        .from("jobs")
        .insert({
          account_id: ctx.accountId,
          contact_id: contact.value,
          website_order_id,
          website_item_id: itemId,
          service_name: serviceName,
          assignee_id: assigneeId,
          due_date: dueDate,
          amount,
          notes,
          ...(unpaid ? { payment_status: "unpaid" } : {}),
        })
        .select(JOB_SELECT)
        .single();
    let { data: job, error } = await insert(orderId);
    // More services on the same offline receipt: OFF-R1024-2, -3, …
    for (let attempt = 2; offline && error?.code === "23505" && attempt <= 20; attempt++) {
      ({ data: job, error } = await insert(orderFor(attempt)!));
    }
    if (unpaid && isMissingColumn(error)) {
      return NextResponse.json({ error: "'Not paid yet' isn't set up yet (migration 101)." }, { status: 503 });
    }
    if (error || !job) return jobsDbError(error, "create the job");

    if (taskRef.value) {
      const { error: linkErr } = await supabaseAdmin()
        .from("action_items")
        .update({ job_id: job.id })
        .eq("id", taskRef.value)
        .eq("account_id", ctx.accountId)
        .is("job_id", null);
      if (linkErr) console.error("[jobs] task not linked to the new job:", linkErr.message);
    }

    const evErr = await recordJobEvents(ctx.supabase, ctx.userId, [
      { job_id: job.id, event_type: "created", to_stage: job.stage, details: {
          source: offline ? "offline" : "manual",
          ...(unpaid ? { unpaid: true } : {}),
          ...(taskRef.value ? { task_id: taskRef.value } : {}),
        } },
    ]);
    if (evErr) console.error("[jobs] history write failed:", evErr);
    // A new client's first job: whoever it went to now handles the client.
    if (contact.value && assigneeId) {
      await claimClientIfUnhandled(supabaseAdmin(), ctx.accountId, contact.value, assigneeId);
    }
    if (assigneeId && assigneeId !== ctx.userId) {
      await notifyJobsAssigned(supabaseAdmin(), ctx.accountId, [
        {
          jobId: job.id,
          assigneeId,
          service: serviceName,
          client: (job as { contact?: { name?: string | null } | null }).contact?.name ?? null,
          actorId: ctx.userId,
          actorName: await actorName(supabaseAdmin(), ctx.userId),
        },
      ]);
    }

    return NextResponse.json(
      { job: { ...job, website_order_url: websiteOrderUrl(job.website_order_id) } },
      { status: 201 },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
