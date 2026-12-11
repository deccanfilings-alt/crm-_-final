import type { JobStage } from "./stages";
import { isOfflineOrder, offlineLabel } from "./offline";
import type { JobPaymentStatus, LinkedInvoice } from "./payment";

/** A job as the /api/jobs routes return it. */
export interface Job {
  id: string;
  account_id: string;
  contact_id: string | null;
  website_order_id: string;
  website_item_id: number | null;
  service_name: string;
  stage: JobStage;
  stage_reason: string | null;
  assignee_id: string | null;
  due_date: string | null;
  amount: number | null;
  currency: string | null;
  notes: string | null;
  ack_number: string | null;
  ack_file_path: string | null;
  closed_at: string | null;
  last_website_status: string | null;
  last_synced_at: string | null;
  sync_error: string | null;
  created_at: string;
  updated_at: string;
  contact: { id: string; name: string | null; phone: string | null; company: string | null } | null;
  assignee: { user_id: string; full_name: string | null; avatar_url: string | null } | null;
  website_order_url: string | null;
  /** Migration 101 (absent before it runs). NULL = paid. */
  payment_status?: JobPaymentStatus | null;
  quotation_id?: string | null;
  invoice_id?: string | null;
  /** The linked invoice, added by the API. */
  invoice?: LinkedInvoice | null;
}

export interface JobEvent {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  event_type: string;
  from_stage: JobStage | null;
  to_stage: JobStage | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface TeamMember {
  user_id: string;
  full_name: string;
  email: string | null;
}

/** "Order #123 · item 4" */
export function orderLabel(job: Pick<Job, "website_order_id" | "website_item_id">): string {
  if (isOfflineOrder(job.website_order_id)) return offlineLabel(job.website_order_id);
  return `Order #${job.website_order_id}${job.website_item_id ? ` · item ${job.website_item_id}` : ""}`;
}

export function clientLabel(job: Pick<Job, "contact">): string {
  return job.contact?.name || job.contact?.phone || "No client linked";
}
