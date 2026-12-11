// Helpers shared by the /api/jobs routes.
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isOfflineOrder } from "./offline";
import type { LinkedInvoice } from "./payment";

type PgError = { code?: string; message?: string } | null | undefined;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_NOTES_LENGTH = 5000;

/** Columns the Jobs screen needs, with the client and assignee. */
export const JOB_SELECT =
  "*, contact:contacts(id, name, phone, company), assignee:profiles!jobs_assignee_id_fkey(user_id, full_name, avatar_url)";

function isSchemaMissing(err: PgError): boolean {
  return !!err?.code && ["42P01", "42703", "PGRST200", "PGRST204", "PGRST205"].includes(err.code);
}

export function jobsDbError(err: PgError, label: string): NextResponse {
  if (isSchemaMissing(err)) {
    return NextResponse.json(
      { error: "Jobs aren't set up yet. Run migration 082_jobs.sql in Supabase." },
      { status: 503 },
    );
  }
  if (err?.code === "23505") {
    return NextResponse.json({ error: "A job for that order item already exists" }, { status: 409 });
  }
  if (err?.code === "42501") {
    return NextResponse.json({ error: "You don't have permission to do that" }, { status: 403 });
  }
  if (err?.code === "23514") {
    return NextResponse.json({ error: "That change isn't allowed for this job" }, { status: 400 });
  }
  console.error(`[jobs] ${label}:`, err);
  return NextResponse.json({ error: `Could not ${label}` }, { status: 500 });
}

/** Escape % _ \ so user text matches literally in an ILIKE pattern. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Link to the order in the website's admin, from the
 * WEBSITE_ORDER_URL_TEMPLATE env var (e.g.
 * "https://deccanfilings.com/admin/orders/{order_id}"). Null when unset.
 */
export function websiteOrderUrl(orderId: string, template = process.env.WEBSITE_ORDER_URL_TEMPLATE): string | null {
  if (isOfflineOrder(orderId)) return null;
  if (!template || !template.includes("{order_id}")) return null;
  return template.replace("{order_id}", encodeURIComponent(orderId));
}

export interface JobEventInput {
  job_id: string;
  event_type: string;
  from_stage?: string | null;
  to_stage?: string | null;
  details?: Record<string, unknown>;
}

/** Append history rows as the signed-in user (RLS: actor_id = auth.uid()). */
export async function recordJobEvents(
  supabase: SupabaseClient,
  actorId: string,
  events: JobEventInput[],
): Promise<PgError> {
  if (events.length === 0) return null;
  const { error } = await supabase.from("job_events").insert(
    events.map((e) => ({
      job_id: e.job_id,
      actor_id: actorId,
      event_type: e.event_type,
      from_stage: e.from_stage ?? null,
      to_stage: e.to_stage ?? null,
      details: e.details ?? {},
    })),
  );
  return error;
}

/** Postgres / PostgREST "column or table doesn't exist" (a migration not run yet). */
export function isMissingColumn(err: PgError): boolean {
  return isSchemaMissing(err);
}

/**
 * Add `invoice` (id, number, status, totals) to each job that has an
 * invoice_id (migration 101). Jobs without one, or before the migration,
 * get invoice: null. A failed lookup leaves them null; never throws.
 */
export async function attachInvoices<T extends { invoice_id?: string | null }>(
  supabase: SupabaseClient,
  jobs: T[],
): Promise<(T & { invoice: LinkedInvoice | null })[]> {
  const ids = [...new Set(jobs.map((j) => j.invoice_id).filter((v): v is string => !!v))];
  const byId = new Map<string, LinkedInvoice>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from("invoices")
      .select("id, invoice_number, status, total_amount, paid_amount")
      .in("id", ids.slice(i, i + 200));
    if (error) {
      console.warn("[jobs] linked invoices not loaded:", error.message);
      break;
    }
    for (const row of (data ?? []) as LinkedInvoice[]) byId.set(row.id, row);
  }
  return jobs.map((j) => ({ ...j, invoice: (j.invoice_id && byId.get(j.invoice_id)) || null }));
}
