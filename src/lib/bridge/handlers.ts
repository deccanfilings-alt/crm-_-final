import type { SupabaseClient } from "@supabase/supabase-js";

import { canonicalPhone, findExistingContact, isUniqueViolation } from "@/lib/contacts/dedupe";
import { getHandledBy, setSourceIfUnknown } from "@/lib/contacts/handled-by";
import { todayIST } from "@/lib/dates";
import { logTaskEvents } from "@/lib/tasks/events";
import { finishJobTasks, notifyJobsAssigned } from "@/lib/jobs/follow-up";
import { NO_ACK_WEBSITE, type JobStage } from "@/lib/jobs/stages";
import type { BridgeEvent, Customer, WhatsappSentEvent } from "./events";
import { websiteStatusEffect } from "./website-status";

/**
 * Applying website events to CRM jobs (docs/bridge-events.md §4).
 * Runs with the service-role client for one CRM account. Every step is
 * safe to repeat: jobs are unique per order item, stage moves only
 * apply if the stage is still what was read, and tasks are only created
 * when none is open.
 */

export interface BridgeContext {
  admin: SupabaseClient;
  accountId: string;
  /** Account owner: creator of contacts/tasks made by the bridge. */
  ownerUserId: string;
  unpaidLeadsEnabled: boolean;
}

export type HandlerOutcome = { result: "processed" | "ignored"; details: Record<string, unknown> };

const OPEN_TASK = ["todo", "in_progress", "review"];

function orderLabel(ev: { order_id: string; order_number: string | null }) {
  return ev.order_number || ev.order_id;
}

async function check<T>(p: PromiseLike<{ data: T; error: { message?: string } | null }>, label: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${label}: ${error.message ?? "database error"}`);
  return data;
}

/** Find the client by phone, or create them (name only besides phone). */
export async function upsertContact(ctx: BridgeContext, customer: Customer): Promise<string> {
  const existing = await findExistingContact(ctx.admin, ctx.accountId, customer.phone);
  if (existing) {
    const current = existing as { id: string; name?: string | null; phone?: string | null };
    if ((!current.name || current.name === current.phone) && customer.name) {
      await ctx.admin.from("contacts").update({ name: customer.name, updated_at: new Date().toISOString() }).eq("id", current.id);
    }
    return current.id;
  }
  const { data, error } = await ctx.admin
    .from("contacts")
    .insert({
      user_id: ctx.ownerUserId,
      account_id: ctx.accountId,
      name: customer.name,
      phone: canonicalPhone(customer.phone),
    })
    .select("id")
    .single();
  if (error) {
    if (isUniqueViolation(error)) {
      const raced = await findExistingContact(ctx.admin, ctx.accountId, customer.phone);
      if (raced) return (raced as { id: string }).id;
    }
    throw new Error(`create contact: ${error.message}`);
  }
  // A client the website brought in (does nothing before migration 092).
  await setSourceIfUnknown(ctx.admin, ctx.accountId, data.id as string, "website");
  return data.id as string;
}

async function addJobEvents(
  ctx: BridgeContext,
  rows: Array<{ job_id: string; event_type: string; from_stage?: string | null; to_stage?: string | null; details: Record<string, unknown> }>,
) {
  if (rows.length === 0) return;
  await check(
    ctx.admin.from("job_events").insert(
      rows.map((r) => ({ actor_id: null, from_stage: null, to_stage: null, ...r })),
    ),
    "write job history",
  );
}

/** Move a job only if its stage is still `from`. Returns true if moved. */
async function moveJob(ctx: BridgeContext, jobId: string, from: JobStage, to: JobStage, reason: string | null) {
  const moved = await check(
    ctx.admin
      .from("jobs")
      .update(
        to === "closed"
          ? // No acknowledgement step any more: record why there's no file (094 needs a file or a reason).
            { stage: to, stage_reason: null, closed_at: new Date().toISOString(), ack_waived_reason: NO_ACK_WEBSITE, ack_waived_by: null }
          : { stage: to, stage_reason: to === "awaiting_client" ? reason : null, closed_at: null },
      )
      .eq("id", jobId)
      .eq("account_id", ctx.accountId)
      .eq("stage", from)
      .select("id"),
    "move job",
  );
  return Array.isArray(moved) && moved.length > 0;
}

interface JobRow {
  id: string;
  stage: JobStage;
  stage_reason: string | null;
  website_item_id: number | null;
  service_name: string;
  assignee_id: string | null;
  contact_id: string | null;
}

async function jobsFor(ctx: BridgeContext, orderId: string, itemId: number | null): Promise<JobRow[]> {
  let q = ctx.admin
    .from("jobs")
    .select("id, stage, stage_reason, website_item_id, service_name, assignee_id, contact_id")
    .eq("account_id", ctx.accountId)
    .eq("website_order_id", orderId);
  if (itemId !== null) q = q.eq("website_item_id", itemId);
  return ((await check(q, "load jobs")) ?? []) as JobRow[];
}

// ---------------------------------------------------------------------

async function orderPaid(ctx: BridgeContext, ev: Extract<BridgeEvent, { event_type: "order_paid" }>): Promise<HandlerOutcome> {
  const contactId = await upsertContact(ctx, ev.customer);
  // An existing client's order goes straight to whoever handles them; a new
  // client's stays unassigned, for the front office's "To assign" list.
  const handledBy = await getHandledBy(ctx.admin, ctx.accountId, contactId);
  const rows = ev.items.map((it) => ({
    account_id: ctx.accountId,
    contact_id: contactId,
    assignee_id: handledBy,
    website_order_id: ev.order_id,
    website_item_id: it.item_id,
    service_name: it.service_name,
    service_id: it.service_id,
    service_category: it.category,
    amount: it.amount,
    currency: it.currency,
    stage: it.documents_uploaded ? "docs_received" : "new",
    // What the website shows for a freshly paid item; the CRM only sends
    // a status when the job's mapped status differs from this.
    last_website_status: "placed",
  }));
  const created = ((await check(
    ctx.admin
      .from("jobs")
      .upsert(rows, { onConflict: "account_id,website_order_id,website_item_id", ignoreDuplicates: true })
      .select("id, stage, website_item_id"),
    "create jobs",
  )) ?? []) as Array<{ id: string; stage: string; website_item_id: number }>;

  await addJobEvents(
    ctx,
    created.map((j) => ({
      job_id: j.id,
      event_type: "created",
      to_stage: j.stage,
      details: {
        source: "website",
        event_id: ev.event_id,
        order_id: ev.order_id,
        item_id: j.website_item_id,
        ...(handledBy ? { assigned_to_handler: handledBy } : {}),
      },
    })),
  );
  // The person who handles the client hears about their new work.
  if (handledBy && created.length > 0) {
    await notifyJobsAssigned(
      ctx.admin,
      ctx.accountId,
      created.map((j) => ({
        jobId: j.id,
        assigneeId: handledBy,
        service: ev.items.find((it) => it.item_id === j.website_item_id)?.service_name ?? "Website order",
        client: ev.customer?.name ?? null,
        actorId: null,
      })),
    );
  }
  return {
    result: "processed",
    details: { contact_id: contactId, jobs_created: created.length, jobs_existing: ev.items.length - created.length },
  };
}

async function documentsUploaded(
  ctx: BridgeContext,
  ev: Extract<BridgeEvent, { event_type: "documents_uploaded" }>,
): Promise<HandlerOutcome> {
  const jobs = await jobsFor(ctx, ev.order_id, ev.item_id);
  if (jobs.length === 0) return { result: "ignored", details: { reason: "no job for this order yet" } };

  const moved: string[] = [];
  for (const job of jobs) {
    if (job.stage !== "new" && job.stage !== "awaiting_client") continue;
    if (await moveJob(ctx, job.id, job.stage, "docs_received", null)) moved.push(job.id);
  }
  if (moved.length === 0) return { result: "ignored", details: { reason: "jobs already past awaiting documents" } };

  const documents = ev.documents.map((d) => ({ document_id: d.document_id, folder: d.folder }));
  await addJobEvents(
    ctx,
    moved.map((id) => ({
      job_id: id,
      event_type: "stage_changed",
      from_stage: jobs.find((j) => j.id === id)!.stage,
      to_stage: "docs_received",
      details: { source: "website", event_id: ev.event_id, documents },
    })),
  );

  // Open tasks for those jobs are done: the client sent their documents.
  const now = new Date().toISOString();
  const completed = ((await check(
    ctx.admin
      .from("action_items")
      .update({ status: "completed", completed_at: now, updated_at: now })
      .in("job_id", moved)
      .in("status", OPEN_TASK)
      .select("id"),
    "complete tasks",
  )) ?? []) as Array<{ id: string }>;
  // History line per task. Never fails the event: the jobs already moved.
  await logTaskEvents(
    ctx.admin,
    completed.map((t) => ({
      action_item_id: t.id,
      account_id: ctx.accountId,
      actor_id: null,
      event: "completed_by_document_upload" as const,
      to_value: `Order ${ev.order_id}`,
    })),
  );
  return { result: "processed", details: { jobs_moved: moved.length, tasks_completed: completed.length } };
}

async function itemStatusChanged(
  ctx: BridgeContext,
  ev: Extract<BridgeEvent, { event_type: "item_status_changed" }>,
): Promise<HandlerOutcome> {
  const [job] = await jobsFor(ctx, ev.order_id, ev.item_id);
  if (!job) return { result: "ignored", details: { reason: "no job for this item" } };

  // The website now has this status: remember it so the CRM doesn't
  // send the same status back (no echo, plan §1.3).
  await check(
    ctx.admin.from("jobs").update({ last_website_status: ev.status }).eq("id", job.id).eq("account_id", ctx.accountId),
    "record website status",
  );

  const effect = websiteStatusEffect(job.stage, ev.status, ev.reason);
  const sameAwaiting = effect.to === "awaiting_client" && job.stage === "awaiting_client" && job.stage_reason === effect.reason;
  let moved = false;
  if (effect.to && effect.to !== job.stage) {
    moved = await moveJob(ctx, job.id, job.stage, effect.to, effect.reason);
  } else if (effect.to === "awaiting_client" && !sameAwaiting) {
    // Already awaiting the client, new reason from the website.
    moved = await moveJob(ctx, job.id, "awaiting_client", "awaiting_client", effect.reason);
  }

  let taskCreated = false;
  if (effect.ackTask) {
    const open = ((await check(
      ctx.admin.from("action_items").select("id").eq("job_id", job.id).eq("source", "bridge").in("status", OPEN_TASK).limit(1),
      "check tasks",
    )) ?? []) as unknown[];
    if (open.length === 0) {
      await check(
        ctx.admin.from("action_items").insert({
          account_id: ctx.accountId,
          agent_id: ctx.ownerUserId,
          assignee_id: job.assignee_id ?? ctx.ownerUserId,
          contact_id: job.contact_id,
          job_id: job.id,
          title: `Upload the acknowledgement: Order #${orderLabel(ev)} – ${job.service_name}`.slice(0, 250),
          description:
            "The website marked this item completed. Upload the filing acknowledgement on the job to close it.",
          priority: "high",
          status: "todo",
          target_date: todayIST(),
          source: "bridge",
          requires_review: false,
        }),
        "create task",
      );
      taskCreated = true;
    }
  }

  // Closed by the website: the job's open tasks are done.
  if (moved && effect.to === "closed") {
    await finishJobTasks(ctx.admin, {
      accountId: ctx.accountId,
      jobIds: [job.id],
      outcome: "closed",
      actorId: null,
      label: job.service_name ?? null,
    });
  }

  if (!moved && !taskCreated) return { result: "ignored", details: { reason: "nothing to change", stage: job.stage } };

  if (moved) {
    await addJobEvents(ctx, [
      {
        job_id: job.id,
        event_type: "stage_changed",
        from_stage: job.stage,
        to_stage: effect.to,
        details: {
          source: "website",
          event_id: ev.event_id,
          website_status: ev.status,
          ...(effect.reason ? { reason: effect.reason } : {}),
          ...(ev.changed_by ? { changed_by: ev.changed_by } : {}),
        },
      },
    ]);
  }
  return { result: "processed", details: { job_moved: moved, to_stage: moved ? effect.to : null, ack_task_created: taskCreated } };
}

async function orderCancelled(
  ctx: BridgeContext,
  ev: Extract<BridgeEvent, { event_type: "order_cancelled" }>,
): Promise<HandlerOutcome> {
  const jobs = (await jobsFor(ctx, ev.order_id, ev.item_id)).filter((j) => j.stage !== "cancelled");
  if (jobs.length === 0) return { result: "ignored", details: { reason: "no job to cancel" } };
  const moved: JobRow[] = [];
  for (const job of jobs) {
    if (await moveJob(ctx, job.id, job.stage, "cancelled", null)) moved.push(job);
  }
  if (moved.length === 0) return { result: "ignored", details: { reason: "jobs changed meanwhile" } };
  await addJobEvents(
    ctx,
    moved.map((j) => ({
      job_id: j.id,
      event_type: "stage_changed",
      from_stage: j.stage,
      to_stage: "cancelled",
      details: { source: "website", event_id: ev.event_id, kind: ev.kind, ...(ev.reason ? { reason: ev.reason } : {}) },
    })),
  );
  // Their open tasks are no longer needed.
  const tasks = await finishJobTasks(ctx.admin, {
    accountId: ctx.accountId,
    jobIds: moved.map((j) => j.id),
    outcome: "cancelled",
    actorId: null,
    label: `Order ${ev.order_id}`,
  });
  return { result: "processed", details: { jobs_cancelled: moved.length, tasks_cancelled: tasks.count } };
}

async function orderPlacedUnpaid(
  ctx: BridgeContext,
  ev: Extract<BridgeEvent, { event_type: "order_placed_unpaid" }>,
): Promise<HandlerOutcome> {
  if (!ctx.unpaidLeadsEnabled) return { result: "ignored", details: { reason: "BRIDGE_UNPAID_LEADS is off" } };
  const contactId = await upsertContact(ctx, ev.customer);
  const services = ev.items.map((i) => i.service_name).join(", ");
  await check(
    ctx.admin.from("action_items").insert({
      account_id: ctx.accountId,
      agent_id: ctx.ownerUserId,
      assignee_id: ctx.ownerUserId,
      contact_id: contactId,
      title: `Follow up unpaid order #${orderLabel(ev)}`.slice(0, 250),
      description: `Order placed on the website but not paid within 2 hours. Services: ${services}`.slice(0, 2000),
      priority: "normal",
      status: "todo",
      target_date: todayIST(),
      source: "bridge",
      requires_review: false,
    }),
    "create follow-up task",
  );
  return { result: "processed", details: { contact_id: contactId, task_created: true } };
}

/** Order events; `whatsapp_sent` is handled in whatsapp-copy.ts. */
export function applyBridgeEvent(ctx: BridgeContext, ev: Exclude<BridgeEvent, WhatsappSentEvent>): Promise<HandlerOutcome> {
  switch (ev.event_type) {
    case "order_paid":
      return orderPaid(ctx, ev);
    case "documents_uploaded":
      return documentsUploaded(ctx, ev);
    case "item_status_changed":
      return itemStatusChanged(ctx, ev);
    case "order_cancelled":
      return orderCancelled(ctx, ev);
    case "order_placed_unpaid":
      return orderPlacedUnpaid(ctx, ev);
  }
}
