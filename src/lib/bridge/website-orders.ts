import type { SupabaseClient } from "@supabase/supabase-js";

import { todayIST } from "@/lib/dates";
import { NO_ACK_WEBSITE, type JobStage } from "@/lib/jobs/stages";
import { isInStep } from "@/lib/jobs/sync-state";
import { upsertContact, type BridgeContext } from "./handlers";
import { DEFAULT_REJECT_REASON } from "./website-status";
import { WEBSITE_PATHS, getJson, type FetchLike, type WebsiteConfig } from "./website-client";

/**
 * Reading the website's orders (docs/bridge-events.md §12.7) for the
 * one-time import (bridge plan 5.1) and the nightly check (5.2).
 */

export interface WebsiteItem {
  order_id: string;
  order_number: string | null;
  item_id: number;
  service_id: number | null;
  service_name: string;
  category: string | null;
  amount: string | null;
  currency: string | null;
  status: "placed" | "in_progress" | "completed" | "rejected";
  status_reason: string | null;
  payment_status: string;
  customer: { name: string | null; phone: string | null } | null;
  updated_at: string;
}

const STATUSES = new Set(["placed", "in_progress", "completed", "rejected"]);
const MAX_PAGES = 200;
const PAGE_SIZE = 500;

function toItem(raw: unknown): WebsiteItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const itemId = Number(r.item_id);
  if (typeof r.order_id !== "string" || !Number.isInteger(itemId) || itemId <= 0) return null;
  if (typeof r.status !== "string" || !STATUSES.has(r.status)) return null;
  const c = r.customer && typeof r.customer === "object" ? (r.customer as Record<string, unknown>) : null;
  return {
    order_id: r.order_id,
    order_number: typeof r.order_number === "string" ? r.order_number : null,
    item_id: itemId,
    service_id: Number.isInteger(Number(r.service_id)) && r.service_id !== null ? Number(r.service_id) : null,
    service_name: (typeof r.service_name === "string" && r.service_name.trim()) || "Service",
    category: typeof r.category === "string" ? r.category.slice(0, 100) || null : null,
    amount: typeof r.amount === "string" && /^\d+(\.\d{1,2})?$/.test(r.amount) ? r.amount : null,
    currency: typeof r.currency === "string" ? r.currency : null,
    status: r.status as WebsiteItem["status"],
    status_reason: typeof r.status_reason === "string" ? r.status_reason : null,
    payment_status: typeof r.payment_status === "string" ? r.payment_status : "",
    customer: c
      ? { name: typeof c.name === "string" ? c.name : null, phone: typeof c.phone === "string" ? c.phone : null }
      : null,
    updated_at: typeof r.updated_at === "string" ? r.updated_at : "",
  };
}

export type FetchItemsResult = { ok: true; items: WebsiteItem[] } | { ok: false; error: string };

/** All order items changed since `updatedSince`, following the website's paging. */
export async function fetchWebsiteItems(
  cfg: WebsiteConfig,
  updatedSince: string,
  opts: { fetchImpl?: FetchLike } = {},
): Promise<FetchItemsResult> {
  const items: WebsiteItem[] = [];
  let offset = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const qs = new URLSearchParams({ updated_since: updatedSince, limit: String(PAGE_SIZE), offset: String(offset) });
    const out = await getJson(cfg, `${WEBSITE_PATHS.orders}?${qs.toString()}`, { fetchImpl: opts.fetchImpl });
    if (out.kind === "error") return { ok: false, error: `${out.error} (${out.code})` };
    const list = Array.isArray(out.body.items) ? out.body.items : [];
    for (const raw of list) {
      const item = toItem(raw);
      if (item) items.push(item);
    }
    if (out.body.has_more !== true || typeof out.body.next_offset !== "number") return { ok: true, items };
    offset = out.body.next_offset;
  }
  return { ok: false, error: "Too many pages from the website" };
}

// --------------------------------------------------------------------- import

export interface ImportPlanRow {
  item: WebsiteItem;
  stage: JobStage;
  reason: string | null;
}

export interface ImportPlan {
  rows: ImportPlanRow[];
  counts: {
    website_items: number;
    unpaid: number;
    already_in_crm: number;
    completed_skipped: number;
    no_phone: number;
    to_create: number;
  };
}

const IMPORT_STAGE: Record<WebsiteItem["status"], JobStage> = {
  placed: "new",
  in_progress: "preparing",
  rejected: "awaiting_client",
  completed: "closed", // 11 Dec 2026: no acknowledgement step (was "filed")
};

/** Which website items become jobs. Pure, so the dry run and the import agree. */
export function planImport(
  items: WebsiteItem[],
  existing: Set<string>,
  opts: { includeCompleted?: boolean } = {},
): ImportPlan {
  const counts = { website_items: items.length, unpaid: 0, already_in_crm: 0, completed_skipped: 0, no_phone: 0, to_create: 0 };
  const rows: ImportPlanRow[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const key = `${item.order_id}#${item.item_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (item.payment_status !== "paid") {
      counts.unpaid++;
      continue;
    }
    if (existing.has(key)) {
      counts.already_in_crm++;
      continue;
    }
    if (item.status === "completed" && !opts.includeCompleted) {
      counts.completed_skipped++;
      continue;
    }
    if (!item.customer?.phone || item.customer.phone.replace(/\D/g, "").length < 10) {
      counts.no_phone++;
      continue;
    }
    const stage = IMPORT_STAGE[item.status];
    rows.push({
      item,
      stage,
      reason: stage === "awaiting_client" ? (item.status_reason?.trim() || DEFAULT_REJECT_REASON).slice(0, 500) : null,
    });
  }
  counts.to_create = rows.length;
  return { rows, counts };
}

/** Keys "order#item" of the jobs the account already has for these orders. */
export async function existingJobKeys(admin: SupabaseClient, accountId: string, orderIds: string[]): Promise<Set<string>> {
  const keys = new Set<string>();
  const unique = [...new Set(orderIds)];
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await admin
      .from("jobs")
      .select("website_order_id, website_item_id")
      .eq("account_id", accountId)
      .in("website_order_id", unique.slice(i, i + 100));
    if (error) throw new Error(`load jobs: ${error.message}`);
    for (const j of (data ?? []) as Array<{ website_order_id: string; website_item_id: number | null }>) {
      keys.add(`${j.website_order_id}#${j.website_item_id}`);
    }
  }
  return keys;
}

/** Create the planned jobs (one per item; existing ones are left alone). */
export async function applyImport(ctx: BridgeContext, plan: ImportPlan): Promise<{ created: number; errors: number }> {
  let created = 0;
  let errors = 0;
  for (const row of plan.rows) {
    const it = row.item;
    try {
      const contactId = await upsertContact(ctx, { name: it.customer?.name?.trim() || null, phone: it.customer!.phone! });
      const { data, error } = await ctx.admin
        .from("jobs")
        .upsert(
          [
            {
              account_id: ctx.accountId,
              contact_id: contactId,
              website_order_id: it.order_id,
              website_item_id: it.item_id,
              service_name: it.service_name.slice(0, 200),
              service_id: it.service_id,
              service_category: it.category,
              amount: it.amount,
              currency: it.currency ?? "INR",
              stage: row.stage,
              stage_reason: row.reason,
              last_website_status: it.status,
              ...(row.stage === "closed"
                ? { closed_at: new Date().toISOString(), ack_waived_reason: NO_ACK_WEBSITE }
                : {}),
            },
          ],
          { onConflict: "account_id,website_order_id,website_item_id", ignoreDuplicates: true },
        )
        .select("id, stage");
      if (error) throw new Error(error.message);
      const job = (data as Array<{ id: string; stage: string }> | null)?.[0];
      if (!job) continue; // created meanwhile
      created++;
      await ctx.admin.from("job_events").insert({
        job_id: job.id,
        actor_id: null,
        event_type: "created",
        from_stage: null,
        to_stage: job.stage,
        details: {
          source: "import",
          order_id: it.order_id,
          item_id: it.item_id,
          website_status: it.status,
          ...(it.status === "completed" ? { note: "imported as completed on the website" } : {}),
        },
      });
    } catch (e) {
      errors++;
      console.error(`[bridge-import] order ${it.order_id} item ${it.item_id}:`, e instanceof Error ? e.message : e);
    }
  }
  return { created, errors };
}

// --------------------------------------------------------------------- nightly check

export interface ReconcileSummary {
  checked: number;
  out_of_sync: number;
  missing_jobs: number;
  task: "created" | "updated" | "none";
}

const OPEN_TASK = ["todo", "in_progress", "review"];
export const RECONCILE_TASK_PREFIX = "Bridge: ";
export const OUT_OF_SYNC_PREFIX = "Out of sync";

/**
 * Compare website items with their jobs. Differences are reported, never
 * fixed silently: the job gets a sync_error and the account owner gets one
 * summary task. Jobs with website updates still queued are skipped.
 */
export async function reconcile(
  ctx: BridgeContext,
  items: WebsiteItem[],
  now: Date = new Date(),
): Promise<ReconcileSummary> {
  const paid = items.filter((i) => i.payment_status === "paid");
  const summary: ReconcileSummary = { checked: 0, out_of_sync: 0, missing_jobs: 0, task: "none" };
  const orderIds = [...new Set(paid.map((i) => i.order_id))];

  type JobLite = { id: string; stage: JobStage; website_order_id: string; website_item_id: number | null; sync_error: string | null };
  const jobs = new Map<string, JobLite>();
  for (let i = 0; i < orderIds.length; i += 100) {
    const { data, error } = await ctx.admin
      .from("jobs")
      .select("id, stage, website_order_id, website_item_id, sync_error")
      .eq("account_id", ctx.accountId)
      .in("website_order_id", orderIds.slice(i, i + 100));
    if (error) throw new Error(`load jobs: ${error.message}`);
    for (const j of (data ?? []) as JobLite[]) jobs.set(`${j.website_order_id}#${j.website_item_id}`, j);
  }

  const jobIds = [...jobs.values()].map((j) => j.id);
  const busy = new Set<string>();
  for (let i = 0; i < jobIds.length; i += 100) {
    const { data } = await ctx.admin
      .from("integration_outbox")
      .select("job_id")
      .in("job_id", jobIds.slice(i, i + 100))
      .in("status", ["pending", "sending"]);
    for (const r of (data ?? []) as Array<{ job_id: string }>) busy.add(r.job_id);
  }

  const lines: string[] = [];
  for (const item of paid) {
    const label = `#${item.order_number || item.order_id} · ${item.service_name}`;
    const job = jobs.get(`${item.order_id}#${item.item_id}`);
    if (!job) {
      summary.missing_jobs++;
      lines.push(`${label}: paid on the website, no job in the CRM`);
      continue;
    }
    if (busy.has(job.id)) continue;
    summary.checked++;
    if (isInStep(job.stage, item.status)) {
      if (job.sync_error?.startsWith(OUT_OF_SYNC_PREFIX)) {
        await ctx.admin.from("jobs").update({ sync_error: null }).eq("id", job.id);
      }
      continue;
    }
    summary.out_of_sync++;
    lines.push(`${label}: website shows "${item.status}", CRM stage is "${job.stage}"`);
    await ctx.admin
      .from("jobs")
      .update({
        sync_error: `${OUT_OF_SYNC_PREFIX}: website shows "${item.status}"`,
        last_website_status: item.status,
      })
      .eq("id", job.id);
  }

  if (lines.length === 0) return summary;

  const title = `${RECONCILE_TASK_PREFIX}${lines.length} website order item${lines.length === 1 ? "" : "s"} out of sync`;
  const shown = lines.slice(0, 50);
  const description = [
    `Nightly check ${now.toISOString().slice(0, 10)}. Fix each one in the CRM or on the website:`,
    ...shown.map((l) => `- ${l}`),
    ...(lines.length > shown.length ? [`…and ${lines.length - shown.length} more`] : []),
  ]
    .join("\n")
    .slice(0, 4000);

  const { data: open } = await ctx.admin
    .from("action_items")
    .select("id, title")
    .eq("account_id", ctx.accountId)
    .eq("source", "bridge")
    .in("status", OPEN_TASK);
  const existing = ((open ?? []) as Array<{ id: string; title: string }>).find((t) =>
    t.title.startsWith(RECONCILE_TASK_PREFIX),
  );
  if (existing) {
    await ctx.admin
      .from("action_items")
      .update({ title, description, updated_at: now.toISOString() })
      .eq("id", existing.id);
    summary.task = "updated";
  } else {
    const { error } = await ctx.admin.from("action_items").insert({
      account_id: ctx.accountId,
      agent_id: ctx.ownerUserId,
      assignee_id: ctx.ownerUserId,
      title,
      description,
      priority: "high",
      status: "todo",
      target_date: todayIST(),
      source: "bridge",
      requires_review: false,
    });
    if (error) throw new Error(`create summary task: ${error.message}`);
    summary.task = "created";
  }
  return summary;
}
