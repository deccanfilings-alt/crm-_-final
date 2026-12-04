// ============================================================
// Record Payment: one payment received now, added to what was
// already paid (it used to overwrite it). Pure: works out the update
// so status, paid amount and balance always agree.
//
// There's no payments table yet, so each payment also adds one line
// to payment_notes ("Received ₹… on … via …, ref …"); that's the
// payment history until a proper ledger exists. payment_notes isn't
// printed on the invoice PDF.
// ============================================================

import { round2 } from "./revisions";

export interface PayableInvoice {
  status: string;
  total_amount: number | string;
  paid_amount?: number | string | null;
  paid_at?: string | null;
  payment_reference?: string | null;
  payment_notes?: string | null;
}

export interface PaymentInput {
  /** This payment only; blank = the remaining balance. */
  amount?: unknown;
  method?: unknown;
  reference?: unknown;
  notes?: unknown;
  /** YYYY-MM-DD or ISO; blank = now. */
  paidAt?: unknown;
}

export type PaymentResult =
  | {
      ok: true;
      amount: number;
      paidTotal: number;
      balance: number;
      status: "paid" | "partially_paid";
      update: Record<string, unknown>;
    }
  | { ok: false; status: number; code: string; error: string };

const METHODS = new Set(["upi", "bank_transfer", "card", "cheque", "cash", "other"]);
const EPS = 0.005;

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** Has this reference (UTR / cheque no.) already been recorded on this invoice? */
export function isDuplicateReference(inv: PayableInvoice, reference: string): boolean {
  if (!reference) return false;
  const ref = reference.toLowerCase();
  if ((inv.payment_reference ?? "").trim().toLowerCase() === ref) return true;
  return (inv.payment_notes ?? "")
    .toLowerCase()
    .split("\n")
    .some((line) => line.includes(`ref ${ref}.`) || line.includes(`ref ${ref},`) || line.endsWith(`ref ${ref}`));
}

export function applyPayment(inv: PayableInvoice, input: PaymentInput, now: Date = new Date()): PaymentResult {
  if (inv.status === "cancelled") return { ok: false, status: 400, code: "cancelled", error: "This document is cancelled" };

  const total = round2(Number(inv.total_amount) || 0);
  const already = round2(Number(inv.paid_amount) || 0);
  const remaining = round2(total - already);
  if (remaining <= EPS) {
    return { ok: false, status: 409, code: "already_paid", error: "This invoice is already fully paid" };
  }

  let amount: number;
  if (input.amount === undefined || input.amount === null || input.amount === "") amount = remaining;
  else {
    amount = round2(Number(input.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, status: 400, code: "bad_amount", error: "Enter the amount received" };
    }
  }
  if (amount > remaining + EPS) {
    return {
      ok: false,
      status: 400,
      code: "over_balance",
      error: `That's more than the balance of ${inr(remaining)} (${inr(already)} already paid of ${inr(total)}).`,
    };
  }

  const method = METHODS.has(str(input.method, 30)) ? str(input.method, 30) : "upi";
  const reference = str(input.reference, 100);
  if (isDuplicateReference(inv, reference)) {
    return {
      ok: false,
      status: 409,
      code: "duplicate_reference",
      error: `A payment with reference ${reference} is already recorded on this invoice.`,
    };
  }

  const rawDate = str(input.paidAt, 40);
  const parsed = rawDate ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? `${rawDate}T12:00:00+05:30` : rawDate) : now;
  const paidAt = Number.isFinite(parsed.getTime()) ? parsed : now;

  const paidTotal = round2(already + amount);
  const balance = round2(Math.max(0, total - paidTotal));
  const status: "paid" | "partially_paid" = balance <= EPS ? "paid" : "partially_paid";

  const day = paidAt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
  const note = str(input.notes, 300);
  const line = [`Received ${inr(amount)} on ${day} via ${method}`, reference ? `ref ${reference}` : "", note].filter(Boolean).join(", ");
  const notes = [inv.payment_notes?.trim(), line].filter(Boolean).join("\n").slice(-4000);

  return {
    ok: true,
    amount,
    paidTotal,
    balance,
    status,
    update: {
      status,
      paid_amount: paidTotal,
      balance_amount: balance,
      payment_method: method,
      payment_reference: reference || inv.payment_reference || null,
      payment_notes: notes,
      // First payment date while part-paid; the final payment's date once paid.
      paid_at: status === "paid" ? paidAt.toISOString() : (inv.paid_at ?? paidAt.toISOString()),
      updated_at: now.toISOString(),
    },
  };
}
