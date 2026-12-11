// Where a job's money stands (migration 101, "pre-orders").
//
// Work often starts before the client pays. A job is:
//   - linked to an invoice  -> the invoice decides (paid / part paid / invoiced)
//   - payment_status unpaid -> "Not paid" (pre-order, nothing billed yet)
//   - anything else         -> "Paid" (website orders and older jobs)
// A cancelled invoice doesn't count: the job's own status decides.

export type JobPaymentStatus = "unpaid" | "paid";

export interface LinkedInvoice {
  id: string;
  invoice_number: string | null;
  status: string | null;
  total_amount: number | null;
  paid_amount: number | null;
}

export type JobPaymentKey = "paid" | "part_paid" | "invoiced" | "not_paid";

export interface JobPayment {
  key: JobPaymentKey;
  label: string;
  /** Short explanation for a tooltip. */
  hint: string;
  /** True when money is still owed (everything except "paid"). */
  owed: boolean;
}

export interface JobPaymentInput {
  payment_status?: string | null;
  invoice?: LinkedInvoice | null;
}

const PAID: JobPayment = { key: "paid", label: "Paid", hint: "Paid", owed: false };

export function jobPayment(job: JobPaymentInput): JobPayment {
  const inv = job.invoice;
  if (inv && inv.status && inv.status !== "cancelled") {
    const no = inv.invoice_number ? ` ${inv.invoice_number}` : "";
    if (inv.status === "paid") return { ...PAID, hint: `Invoice${no} paid` };
    if (inv.status === "partially_paid") {
      return { key: "part_paid", label: "Part paid", hint: `Invoice${no} partly paid`, owed: true };
    }
    return { key: "invoiced", label: "Invoiced", hint: `Invoice${no} sent, not paid yet`, owed: true };
  }
  if (job.payment_status === "unpaid") {
    return { key: "not_paid", label: "Not paid", hint: "Pre-order: work started before payment", owed: true };
  }
  return PAID;
}

export const PAYMENT_FILTERS = ["owed", "not_paid", "invoiced", "paid"] as const;
export type PaymentFilter = (typeof PAYMENT_FILTERS)[number];

export function isPaymentFilter(v: unknown): v is PaymentFilter {
  return typeof v === "string" && (PAYMENT_FILTERS as readonly string[]).includes(v);
}

/** "owed" = anything not paid; "invoiced" includes part paid. */
export function matchesPaymentFilter(p: JobPayment, filter: PaymentFilter): boolean {
  if (filter === "owed") return p.owed;
  if (filter === "invoiced") return p.key === "invoiced" || p.key === "part_paid";
  return p.key === filter;
}
