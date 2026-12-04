import { describe, expect, it } from "vitest";
import { applyPayment, isDuplicateReference } from "./record-payment";

const NOW = new Date("2026-12-05T06:30:00Z");
const inv = (o: Record<string, unknown> = {}) => ({ status: "sent", total_amount: 10000, paid_amount: 0, ...o });

describe("applyPayment", () => {
  it("a part payment adds to what was already paid (doesn't overwrite)", () => {
    const first = applyPayment(inv(), { amount: 4000, method: "upi", reference: "UTR1" }, NOW);
    expect(first).toMatchObject({ ok: true, amount: 4000, paidTotal: 4000, balance: 6000, status: "partially_paid" });
    if (!first.ok) throw new Error();

    const second = applyPayment(inv(first.update), { amount: 2500, method: "bank_transfer", reference: "UTR2" }, NOW);
    expect(second).toMatchObject({ ok: true, paidTotal: 6500, balance: 3500, status: "partially_paid" });
    if (!second.ok) throw new Error();
    // Both payments stay in the history.
    expect(String(second.update.payment_notes).split("\n")).toHaveLength(2);
    expect(second.update.payment_notes).toContain("ref UTR1");
    expect(second.update.payment_notes).toContain("ref UTR2");

    const last = applyPayment(inv(second.update), { amount: 3500, reference: "UTR3" }, NOW);
    expect(last).toMatchObject({ ok: true, paidTotal: 10000, balance: 0, status: "paid" });
  });

  it("blank amount = the remaining balance", () => {
    const r = applyPayment(inv({ paid_amount: 7000 }), { amount: "" }, NOW);
    expect(r).toMatchObject({ ok: true, amount: 3000, paidTotal: 10000, status: "paid" });
  });

  it("refuses more than the balance, zero, negatives and junk", () => {
    expect(applyPayment(inv({ paid_amount: 7000 }), { amount: 3001 }, NOW)).toMatchObject({ ok: false, status: 400, code: "over_balance" });
    for (const amount of [0, -5, "abc"]) {
      expect(applyPayment(inv(), { amount }, NOW)).toMatchObject({ ok: false, status: 400, code: "bad_amount" });
    }
  });

  it("refuses a cancelled or already fully paid invoice", () => {
    expect(applyPayment(inv({ status: "cancelled" }), { amount: 1 }, NOW)).toMatchObject({ ok: false, status: 400, code: "cancelled" });
    expect(applyPayment(inv({ paid_amount: 10000, status: "paid" }), { amount: 1 }, NOW)).toMatchObject({ ok: false, status: 409, code: "already_paid" });
  });

  it("refuses a reference (UTR) already recorded on this invoice", () => {
    const first = applyPayment(inv(), { amount: 1000, reference: "UTR9" }, NOW);
    if (!first.ok) throw new Error();
    const again = applyPayment(inv(first.update), { amount: 1000, reference: "utr9" }, NOW);
    expect(again).toMatchObject({ ok: false, status: 409, code: "duplicate_reference" });
  });

  it("keeps the first payment date while part-paid, the last when paid", () => {
    const first = applyPayment(inv(), { amount: 1000, paidAt: "2026-11-01" }, NOW);
    if (!first.ok) throw new Error();
    const second = applyPayment(inv(first.update), { amount: 1000, paidAt: "2026-11-10" }, NOW);
    if (!second.ok) throw new Error();
    expect(second.update.paid_at).toBe(first.update.paid_at);
    const last = applyPayment(inv(second.update), { paidAt: "2026-11-20" }, NOW);
    if (!last.ok) throw new Error();
    expect(String(last.update.paid_at).slice(0, 10)).toBe("2026-11-20");
  });

  it("unknown method falls back to upi", () => {
    const r = applyPayment(inv(), { amount: 1, method: "bitcoin" }, NOW);
    expect(r.ok && r.update.payment_method).toBe("upi");
  });
});

describe("isDuplicateReference", () => {
  it("matches whole references only", () => {
    const i = inv({ payment_notes: "Received ₹1.00 on 01 Nov 2026 via upi, ref ABC12, note" });
    expect(isDuplicateReference(i, "ABC12")).toBe(true);
    expect(isDuplicateReference(i, "ABC1")).toBe(false);
    expect(isDuplicateReference(i, "")).toBe(false);
  });
});
