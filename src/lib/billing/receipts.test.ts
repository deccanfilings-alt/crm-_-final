import { describe, expect, it } from "vitest";
import {
  parseReceiptInput,
  receiptDefaults,
  receiptErrorResponse,
  receiptableAmount,
  receiptedByInvoice,
  receiptsMissing,
  todayIST,
} from "./receipts";

const NOW = new Date("2026-12-05T06:30:00Z"); // 12:00 IST
const ID1 = "d1111111-1111-4111-8111-111111111111";
const ID2 = "d2222222-2222-4222-8222-222222222222";
const ok = (o: Record<string, unknown> = {}) => ({ lines: [{ invoice_id: ID1, amount: 1500 }], date: "2026-12-05", mode: "Razorpay", ...o });

describe("parseReceiptInput", () => {
  it("accepts a receipt and rounds to paise", () => {
    const r = parseReceiptInput(ok({ lines: [{ invoice_id: ID1, amount: "1499.999" }], remark: "  ID T2609291139428988017227 " }), NOW);
    expect(r).toEqual({
      ok: true,
      input: { invoiceIds: [ID1], amounts: [1500], date: "2026-12-05", mode: "Razorpay", remark: "ID T2609291139428988017227" },
    });
  });

  it("blank remark is null; several invoices keep their order", () => {
    const r = parseReceiptInput(ok({ lines: [{ invoice_id: ID2, amount: 1 }, { invoice_id: ID1, amount: 2 }], remark: " " }), NOW);
    expect(r).toMatchObject({ ok: true, input: { invoiceIds: [ID2, ID1], amounts: [1, 2], remark: null } });
  });

  it.each([
    ["no lines", { lines: [] }],
    ["too many lines", { lines: Array.from({ length: 21 }, (_, i) => ({ invoice_id: `d${String(i).padStart(7, "0")}-1111-4111-8111-111111111111`, amount: 1 })) }],
    ["bad id", { lines: [{ invoice_id: "x", amount: 1 }] }],
    ["duplicate invoice", { lines: [{ invoice_id: ID1, amount: 1 }, { invoice_id: ID1, amount: 2 }] }],
    ["zero", { lines: [{ invoice_id: ID1, amount: 0 }] }],
    ["negative", { lines: [{ invoice_id: ID1, amount: -5 }] }],
    ["junk amount", { lines: [{ invoice_id: ID1, amount: "abc" }] }],
    ["future date", { date: "2026-12-06" }],
    ["bad date", { date: "05/12/2026" }],
    ["no mode", { mode: "  " }],
  ])("refuses %s", (_label, patch) => {
    expect(parseReceiptInput(ok(patch), NOW).ok).toBe(false);
  });

  it("refuses a missing body", () => {
    expect(parseReceiptInput(null, NOW).ok).toBe(false);
  });
});

describe("receiptableAmount / receiptDefaults", () => {
  it("paid minus what's already receipted, never negative", () => {
    expect(receiptableAmount({ paid_amount: 4000 }, 1500)).toBe(2500);
    expect(receiptableAmount({ paid_amount: "1500.00" }, 1500)).toBe(0);
    expect(receiptableAmount({ paid_amount: 100 }, 200)).toBe(0);
    expect(receiptableAmount({}, 0)).toBe(0);
  });

  it("pre-fills from the recorded payment", () => {
    const d = receiptDefaults(
      { paid_amount: 1500, paid_at: "2026-09-29T06:09:00Z", payment_method: "bank_transfer", payment_reference: " UTR123 " },
      0,
      NOW,
    );
    expect(d).toEqual({ amount: 1500, date: "2026-09-29", mode: "Bank Transfer", remark: "UTR123" });
  });

  it("uses India's date for the payment day, and today when there's none", () => {
    expect(receiptDefaults({ paid_amount: 1, paid_at: "2026-09-29T20:00:00Z" }, 0, NOW).date).toBe("2026-09-30");
    expect(receiptDefaults({ paid_amount: 1 }, 0, NOW)).toMatchObject({ date: "2026-12-05", mode: "UPI", remark: "" });
    expect(todayIST(new Date("2026-12-05T19:00:00Z"))).toBe("2026-12-06");
  });
});

describe("receiptedByInvoice", () => {
  it("adds up issued receipts only", () => {
    expect(
      receiptedByInvoice([
        { invoice_id: ID1, receipt_amount: "1000.10", receipt: { status: "issued" } },
        { invoice_id: ID1, receipt_amount: 500.2, receipt: { status: "issued" } },
        { invoice_id: ID1, receipt_amount: 999, receipt: { status: "cancelled" } },
        { invoice_id: ID2, receipt_amount: 10, receipt: { status: "issued" } },
        { invoice_id: null, receipt_amount: 10, receipt: { status: "issued" } },
      ]),
    ).toEqual({ [ID1]: 1500.3, [ID2]: 10 });
  });
});

describe("receiptErrorResponse", () => {
  it("missing migration → 503 with a clear message", async () => {
    for (const code of ["42P01", "PGRST205", "PGRST202", "42883"]) expect(receiptsMissing({ code })).toBe(true);
    const res = receiptErrorResponse({ code: "PGRST205" }, "load receipts");
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/089/);
  });

  it("our own checks pass their message through", async () => {
    const res = receiptErrorResponse({ code: "22023", message: "DF-TI-0001 has 1500 paid and 1500 already on receipts; record the payment first" }, "x");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/already on receipts/);
    expect(receiptErrorResponse({ code: "42501" }, "x").status).toBe(403);
    expect(receiptErrorResponse({ code: "P0002", message: "Invoice not found" }, "x").status).toBe(404);
    expect(receiptErrorResponse({ code: "23505" }, "x").status).toBe(409);
  });
});
