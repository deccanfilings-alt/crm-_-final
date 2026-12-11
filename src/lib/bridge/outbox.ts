import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { websiteStatusFor, type JobStage } from "@/lib/jobs/stages";
import {
  WEBSITE_PATHS,
  postJson,
  postMultipart,
  websiteConfig,
  type FetchLike,
  type WebsiteConfig,
  type WebsiteOutcome,
} from "./website-client";

/**
 * CRM → website outbox (bridge plan phases 3–4, docs/bridge-events.md §12).
 *
 * When staff change a job, the change the website needs is written here
 * first, then delivered (straight after the request, and by the
 * bridge-outbox cron for retries). Each row keeps its event_id across
 * retries, so the website applies it once. Rows for the same job go out
 * one at a time, oldest first: the acknowledgement before "completed".
 */

type Env = Record<string, string | undefined>;

export const OUTBOX_TABLE = "integration_outbox";
export const MAX_ATTEMPTS = 10;
const LOCK_MS = 2 * 60 * 1000;

/** Wait before the next attempt, after `attemptsDone` failed ones (§7), with up to 20% jitter. */
export function backoffMs(attemptsDone: number, random: () => number = Math.random): number {
  const steps = [30_000, 60_000, 5 * 60_000, 15 * 60_000];
  const base = steps[attemptsDone - 1] ?? 60 * 60_000;
  return Math.round(base * (1 + 0.2 * random()));
}

export interface SyncJob {
  id: string;
  account_id: string;
  stage: JobStage;
  stage_reason: string | null;
  website_order_id: string;
  website_item_id: number | null;
  last_website_status: string | null;
  ack_file_path?: string | null;
  ack_number?: string | null;
}

export const SYNC_JOB_COLUMNS =
  "id, account_id, stage, stage_reason, website_order_id, website_item_id, last_website_status, ack_file_path, ack_number";

export type EnqueueResult = { queued: number; skipped?: "not_configured" | "not_a_website_item" | "nothing_to_send" };

/**
 * Queue what the website needs after a job changed.
 *   - acknowledgement: the job's acknowledgement file (sent first);
 *   - the item status, when the job's stage maps to a website status
 *     different from the last one the website had (or is about to get).
 * Nothing is queued when the CRM → website direction isn't configured,
 * so turning it on later doesn't release a backlog of old changes.
 */
export async function enqueueJobSync(
  admin: SupabaseClient,
  job: SyncJob,
  opts: { acknowledgement?: boolean; env?: Env; now?: Date } = {},
): Promise<EnqueueResult> {
  if (!websiteConfig(opts.env)) return { queued: 0, skipped: "not_configured" };
  if (!job.website_item_id || job.website_item_id <= 0) return { queued: 0, skipped: "not_a_website_item" };

  const now = opts.now ?? new Date();
  const rows: Array<Record<string, unknown>> = [];
  const base = { account_id: job.account_id, job_id: job.id, status: "pending", attempts: 0 };

  if (opts.acknowledgement && job.ack_file_path) {
    const eventId = randomUUID();
    rows.push({
      ...base,
      event_id: eventId,
      kind: "acknowledgement",
      payload: {
        event_id: eventId,
        order_id: job.website_order_id,
        item_id: job.website_item_id,
        ack_number: job.ack_number ?? null,
        file_path: job.ack_file_path,
      },
    });
  }

  const target = websiteStatusFor(job.stage);
  if (target) {
    // Compare with what the website will have once queued changes land.
    const { data: queued } = await admin
      .from(OUTBOX_TABLE)
      .select("payload, created_at")
      .eq("job_id", job.id)
      .eq("kind", "item_status")
      .in("status", ["pending", "sending"])
      .order("created_at", { ascending: false })
      .limit(1);
    const pendingStatus = (queued as Array<{ payload: { status?: string } }> | null)?.[0]?.payload?.status;
    const effective = pendingStatus ?? job.last_website_status;
    // Once the website has the item as completed, never send it backwards
    // (11 Dec 2026: moving a job Filed -> Review -> Filed told the client
    // "in progress" again after it was completed). Re-opening a job in the
    // CRM no longer changes the website.
    const wouldUndoCompleted = effective === "completed" && target !== "completed";
    if (target !== effective && !wouldUndoCompleted) {
      const eventId = randomUUID();
      const payload: Record<string, unknown> = {
        event_id: eventId,
        origin: "crm",
        order_id: job.website_order_id,
        item_id: job.website_item_id,
        status: target,
      };
      if (target === "rejected" && job.stage_reason) payload.reason = job.stage_reason.slice(0, 500);
      rows.push({ ...base, event_id: eventId, kind: "item_status", payload });
    }
  }

  if (rows.length === 0) return { queued: 0, skipped: "nothing_to_send" };

  // Explicit, increasing created_at keeps the order within this batch.
  rows.forEach((r, i) => {
    const at = new Date(now.getTime() + i).toISOString();
    r.created_at = at;
    r.updated_at = at;
    r.next_attempt_at = at;
  });

  const { error } = await admin.from(OUTBOX_TABLE).insert(rows);
  if (error) {
    console.error("[bridge-outbox] could not queue:", error.message);
    await admin
      .from("jobs")
      .update({ sync_error: "Couldn't queue the website update (outbox unavailable)" })
      .eq("id", job.id);
    return { queued: 0 };
  }
  return { queued: rows.length };
}

// ---------------------------------------------------------------------

interface OutboxRow {
  id: string;
  event_id: string;
  account_id: string;
  job_id: string | null;
  kind: "item_status" | "acknowledgement";
  payload: Record<string, unknown>;
  status: "pending" | "sending" | "sent" | "failed";
  attempts: number;
  created_at: string;
}

export interface AckFile {
  data: Buffer;
  contentType: string;
}

export interface DeliverOptions {
  env?: Env;
  now?: () => Date;
  fetchImpl?: FetchLike;
  limit?: number;
  random?: () => number;
  /** Load an acknowledgement file from storage (service role). */
  downloadAck?: (path: string) => Promise<AckFile | null>;
}

export interface DeliverSummary {
  configured: boolean;
  sent: number;
  retrying: number;
  failed: number;
  waiting: number;
}

const ACK_TYPES: Record<string, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" };

function extType(path: string): string | null {
  const ext = path.split(".").pop()?.toLowerCase();
  if (ext === "pdf") return "application/pdf";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  return null;
}

async function callWebsite(cfg: WebsiteConfig, row: OutboxRow, opts: DeliverOptions): Promise<WebsiteOutcome> {
  if (row.kind === "item_status") {
    return postJson(cfg, WEBSITE_PATHS.itemStatus, row.payload, { fetchImpl: opts.fetchImpl });
  }
  const p = row.payload as { order_id: string; item_id: number; ack_number?: string | null; file_path: string };
  const contentType = extType(p.file_path);
  if (!contentType) {
    return {
      kind: "error",
      status: null,
      code: "unsupported_file",
      error: "The website accepts PDF, PNG or JPEG acknowledgements only; upload one of those on the job",
      retryable: false,
    };
  }
  const file = opts.downloadAck ? await opts.downloadAck(p.file_path) : null;
  if (!file) {
    return { kind: "error", status: null, code: "file_missing", error: "Couldn't read the acknowledgement file", retryable: true };
  }
  const fields: Record<string, string> = { event_id: row.event_id, item_id: String(p.item_id) };
  if (p.ack_number) fields.ack_number = p.ack_number;
  return postMultipart(
    cfg,
    WEBSITE_PATHS.acknowledgement(p.order_id),
    fields,
    { name: `acknowledgement.${ACK_TYPES[contentType]}`, contentType, data: file.data },
    { fetchImpl: opts.fetchImpl },
  );
}

/** Deliver due rows, oldest first, one at a time per job. */
export async function deliverOutbox(admin: SupabaseClient, opts: DeliverOptions = {}): Promise<DeliverSummary> {
  const summary: DeliverSummary = { configured: false, sent: 0, retrying: 0, failed: 0, waiting: 0 };
  const cfg = websiteConfig(opts.env);
  if (!cfg) return summary;
  summary.configured = true;

  const now = opts.now ?? (() => new Date());
  const limit = opts.limit ?? 25;
  const nowIso = now().toISOString();

  const [pendingRes, staleRes] = await Promise.all([
    admin
      .from(OUTBOX_TABLE)
      .select("*")
      .eq("status", "pending")
      .lte("next_attempt_at", nowIso)
      .order("created_at", { ascending: true })
      .limit(limit),
    // A worker that died mid-send leaves "sending" rows; take them back.
    admin
      .from(OUTBOX_TABLE)
      .select("*")
      .eq("status", "sending")
      .lt("locked_until", nowIso)
      .order("created_at", { ascending: true })
      .limit(limit),
  ]);
  if (pendingRes.error) {
    console.error("[bridge-outbox] could not read the outbox:", pendingRes.error.message);
    return summary;
  }
  const rows = [...((pendingRes.data ?? []) as OutboxRow[]), ...((staleRes.data ?? []) as OutboxRow[])]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .slice(0, limit);

  for (const row of rows) {
    // Wait for older rows of the same job.
    if (row.job_id) {
      const { data: older } = await admin
        .from(OUTBOX_TABLE)
        .select("id")
        .eq("job_id", row.job_id)
        .in("status", ["pending", "sending"])
        .lt("created_at", row.created_at)
        .limit(1);
      if ((older ?? []).length > 0) {
        summary.waiting++;
        continue;
      }
    }

    // Claim it; another worker may have got there first.
    const attempt = row.attempts + 1;
    const { data: claimed } = await admin
      .from(OUTBOX_TABLE)
      .update({
        status: "sending",
        attempts: attempt,
        locked_until: new Date(now().getTime() + LOCK_MS).toISOString(),
        updated_at: now().toISOString(),
      })
      .eq("id", row.id)
      .eq("status", row.status)
      .eq("attempts", row.attempts)
      .select("id");
    if (!claimed || (claimed as unknown[]).length === 0) continue;

    const outcome = await callWebsite(cfg, row, opts);
    const at = now().toISOString();

    if (outcome.kind === "done") {
      await admin
        .from(OUTBOX_TABLE)
        .update({
          status: "sent",
          sent_at: at,
          updated_at: at,
          locked_until: null,
          last_error: null,
          result: { result: outcome.result, details: outcome.body.details ?? null },
        })
        .eq("id", row.id);
      if (row.job_id) {
        const jobUpdate: Record<string, unknown> = { last_synced_at: at, sync_error: null };
        if (row.kind === "item_status") jobUpdate.last_website_status = row.payload.status;
        await admin.from("jobs").update(jobUpdate).eq("id", row.job_id);
      }
      summary.sent++;
      console.log(`[bridge-outbox] ${row.kind} ${row.event_id}: ${outcome.result}`);
      continue;
    }

    const message = `${outcome.error} (${outcome.code})`.slice(0, 500);
    const retry = outcome.retryable && attempt < MAX_ATTEMPTS;
    if (outcome.status === 401) {
      console.error(`[bridge-outbox] website refused the signature (${outcome.code}); check CRM_TO_WEBSITE_SECRET and server clocks`);
    } else {
      console.warn(`[bridge-outbox] ${row.kind} ${row.event_id} attempt ${attempt}: ${outcome.code}`);
    }
    await admin
      .from(OUTBOX_TABLE)
      .update({
        status: retry ? "pending" : "failed",
        next_attempt_at: retry ? new Date(now().getTime() + backoffMs(attempt, opts.random)).toISOString() : at,
        locked_until: null,
        last_error: message,
        updated_at: at,
      })
      .eq("id", row.id);
    if (row.job_id) {
      await admin
        .from("jobs")
        .update({ sync_error: retry ? `Retrying: ${message}` : message })
        .eq("id", row.job_id);
    }
    if (retry) summary.retrying++;
    else summary.failed++;
  }
  return summary;
}

/**
 * Staff asked to retry a job's sync: failed rows go back in the queue
 * (same event_id), and anything still unsent is queued fresh.
 */
export async function retryJobSync(
  admin: SupabaseClient,
  job: SyncJob,
  opts: { env?: Env; now?: Date } = {},
): Promise<{ requeued: number; queued: number; skipped?: EnqueueResult["skipped"] }> {
  if (!websiteConfig(opts.env)) return { requeued: 0, queued: 0, skipped: "not_configured" };
  const nowIso = (opts.now ?? new Date()).toISOString();
  const { data: requeued } = await admin
    .from(OUTBOX_TABLE)
    .update({ status: "pending", attempts: 0, next_attempt_at: nowIso, last_error: null, updated_at: nowIso })
    .eq("job_id", job.id)
    .eq("status", "failed")
    .select("id");
  const fresh = await enqueueJobSync(admin, job, { env: opts.env, now: opts.now });
  if ((requeued ?? []).length > 0 || fresh.queued > 0) {
    await admin.from("jobs").update({ sync_error: null }).eq("id", job.id);
  }
  return { requeued: (requeued ?? []).length, queued: fresh.queued, skipped: fresh.skipped };
}
