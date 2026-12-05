// Receipts (migration 089): input checks, form defaults and error
// mapping. Pure; shared by the API routes, the dialog and the tests.
// The database function billing_create_receipt does the real checks
// (paid amount, same client, numbering) inside one locked transaction.
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Shown on the receipt as typed; the first ones match the invoice payment methods. */
export const PAYMENT_MODES = ["UPI", "Bank Transfer", "Razorpay", "Card", "Cheque", "Cash", "Other"] as const;

const METHOD_LABEL: Record<string, string> = {
  upi: "UPI",
  bank_transfer: "Bank Transfer",
  card: "Card",
  cheque: "Cheque",
  cash: "Cash",
  other: "Other",
};

export const MAX_RECEIPT_INVOICES = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EPS = 0.005;

export const todayIST = (now: Date = new Date()) => new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** What a receipt can still cover on an invoice: paid minus what's already on issued receipts. */
export function receiptableAmount(inv: { paid_amount?: unknown }, receipted: number): number {
  const v = Math.round((Number(inv.paid_amount ?? 0) - receipted) * 100) / 100;
  return v > EPS ? v : 0;
}

export interface ReceiptDefaults {
  amount: number;
  date: string;
  mode: string;
  remark: string;
}

/** Pre-fill for "Make receipt": the unreceipted paid amount, the payment's date, method and reference. */
export function receiptDefaults(
  inv: { paid_amount?: unknown; paid_at?: string | null; payment_method?: string | null; payment_reference?: string | null },
  receipted: number,
  now: Date = new Date(),
): ReceiptDefaults {
  const today = todayIST(now);
  const paidDay = inv.paid_at ? todayIST(new Date(inv.paid_at)) : null;
  return {
    amount: receiptableAmount(inv, receipted),
    date: paidDay && paidDay <= today ? paidDay : today,
    mode: METHOD_LABEL[inv.payment_method ?? ""] ?? "UPI",
    remark: (inv.payment_reference ?? "").trim().slice(0, 200),
  };
}

export interface ReceiptInput {
  invoiceIds: string[];
  amounts: number[];
  date: string;
  mode: string;
  remark: string | null;
}

export type ParsedReceipt = { ok: true; input: ReceiptInput } | { ok: false; error: string };

/**
 * Body: { lines: [{ invoice_id, amount }], date, mode, remark? }.
 * Amounts are rounded to paise; the date can't be in the future.
 */
export function parseReceiptInput(body: unknown, now: Date = new Date()): ParsedReceipt {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const lines = Array.isArray(b.lines) ? b.lines : [];
  if (!lines.length || lines.length > MAX_RECEIPT_INVOICES) {
    return { ok: false, error: `Pick between 1 and ${MAX_RECEIPT_INVOICES} invoices` };
  }
  const invoiceIds: string[] = [];
  const amounts: number[] = [];
  for (const raw of lines) {
    const l = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const id = typeof l.invoice_id === "string" ? l.invoice_id : "";
    if (!UUID.test(id)) return { ok: false, error: "Invalid invoice" };
    if (invoiceIds.includes(id)) return { ok: false, error: "The same invoice is listed twice" };
    const amount = Math.round(Number(l.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Enter an amount above zero" };
    if (amount > 1e11) return { ok: false, error: "That amount is too large" };
    invoiceIds.push(id);
    amounts.push(amount);
  }
  const date = typeof b.date === "string" ? b.date : "";
  if (!DATE.test(date) || Number.isNaN(Date.parse(date))) return { ok: false, error: "Enter the date the money was received" };
  if (date > todayIST(now)) return { ok: false, error: "The date can't be in the future" };
  const mode = typeof b.mode === "string" ? b.mode.trim().slice(0, 40) : "";
  if (!mode) return { ok: false, error: "Choose the payment mode" };
  const remark = typeof b.remark === "string" ? b.remark.trim().slice(0, 200) : "";
  return { ok: true, input: { invoiceIds, amounts, date, mode, remark: remark || null } };
}

type PgError = { code?: string; message?: string } | null | undefined;

/** Receipts table or functions missing: migration 089 not applied yet. */
export function receiptsMissing(err: PgError): boolean {
  return !!err?.code && ["42P01", "42883", "PGRST202", "PGRST205"].includes(err.code);
}

/** Turn a database error from the receipt functions into a response. Our own checks carry a readable message. */
export function receiptErrorResponse(err: PgError, label: string): NextResponse {
  if (receiptsMissing(err)) {
    return NextResponse.json({ error: "Receipts need a database update (migration 089) before they can be used." }, { status: 503 });
  }
  if (err?.code === "42501") return NextResponse.json({ error: "You don't have permission to do that" }, { status: 403 });
  if (err?.code === "22023" || err?.code === "P0002") {
    return NextResponse.json({ error: err.message ?? "Invalid receipt" }, { status: err.code === "P0002" ? 404 : 400 });
  }
  if (err?.code === "23505") return NextResponse.json({ error: "That receipt number is taken. Try again." }, { status: 409 });
  console.error(`[receipts] ${label}:`, err);
  return NextResponse.json({ error: `Could not ${label}` }, { status: 500 });
}

/** Sum of issued receipt amounts per invoice id, from receipt_lines rows joined to their receipt. */
export function receiptedByInvoice(
  rows: Array<{ invoice_id: string | null; receipt_amount: unknown; receipt?: { status?: string } | null }>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (!r.invoice_id || r.receipt?.status !== "issued") continue;
    out[r.invoice_id] = Math.round(((out[r.invoice_id] ?? 0) + Number(r.receipt_amount ?? 0)) * 100) / 100;
  }
  return out;
}

export interface IssuedReceipts {
  /** Issued receipt amount per invoice id. */
  byInvoice: Record<string, number>;
  /** Receipt numbers covering any of the invoices. */
  numbers: string[];
}

/**
 * Issued receipts on these invoices. Before migration 089 there are none,
 * so a missing table reads as empty instead of failing the caller.
 */
export async function issuedReceiptsFor(supabase: SupabaseClient, invoiceIds: string[]): Promise<IssuedReceipts> {
  const empty: IssuedReceipts = { byInvoice: {}, numbers: [] };
  if (!invoiceIds.length) return empty;
  const { data, error } = await supabase
    .from("receipt_lines")
    .select("invoice_id, receipt_amount, receipt:receipts!inner(receipt_number, status)")
    .in("invoice_id", invoiceIds)
    .eq("receipt.status", "issued");
  if (error) {
    if (!receiptsMissing(error)) console.warn("[receipts] lookup failed:", error.message);
    return empty;
  }
  const rows = (data ?? []) as unknown as Array<{ invoice_id: string | null; receipt_amount: unknown; receipt: { receipt_number: string; status: string } | null }>;
  return {
    byInvoice: receiptedByInvoice(rows),
    numbers: [...new Set(rows.filter((r) => r.receipt?.status === "issued").map((r) => r.receipt!.receipt_number))].sort(),
  };
}
