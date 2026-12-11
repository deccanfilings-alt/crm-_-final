import { describe, expect, it } from "vitest";
import { isPaymentFilter, jobPayment, matchesPaymentFilter } from "./payment";

const inv = (status: string) => ({ id: "i", invoice_number: "INV-1", status, total_amount: 100, paid_amount: 0 });

describe("jobPayment", () => {
  it("treats website and older jobs as paid", () => {
    expect(jobPayment({}).key).toBe("paid");
    expect(jobPayment({ payment_status: null }).key).toBe("paid");
    expect(jobPayment({ payment_status: "paid" }).key).toBe("paid");
  });

  it("shows a pre-order as not paid", () => {
    const p = jobPayment({ payment_status: "unpaid" });
    expect(p).toMatchObject({ key: "not_paid", label: "Not paid", owed: true });
  });

  it("lets a linked invoice decide", () => {
    expect(jobPayment({ payment_status: "unpaid", invoice: inv("paid") }).key).toBe("paid");
    expect(jobPayment({ payment_status: "unpaid", invoice: inv("partially_paid") }).key).toBe("part_paid");
    expect(jobPayment({ payment_status: "unpaid", invoice: inv("unpaid") }).key).toBe("invoiced");
    expect(jobPayment({ payment_status: "unpaid", invoice: inv("draft") }).key).toBe("invoiced");
    expect(jobPayment({ invoice: inv("unpaid") }).hint).toContain("INV-1");
  });

  it("ignores a cancelled invoice", () => {
    expect(jobPayment({ payment_status: "unpaid", invoice: inv("cancelled") }).key).toBe("not_paid");
    expect(jobPayment({ invoice: inv("cancelled") }).key).toBe("paid");
  });
});

describe("payment filter", () => {
  it("accepts only known filters", () => {
    expect(isPaymentFilter("owed")).toBe(true);
    expect(isPaymentFilter("x")).toBe(false);
  });

  it("groups owed and invoiced", () => {
    const notPaid = jobPayment({ payment_status: "unpaid" });
    const part = jobPayment({ invoice: inv("partially_paid") });
    const paid = jobPayment({});
    expect(matchesPaymentFilter(notPaid, "owed")).toBe(true);
    expect(matchesPaymentFilter(part, "owed")).toBe(true);
    expect(matchesPaymentFilter(paid, "owed")).toBe(false);
    expect(matchesPaymentFilter(part, "invoiced")).toBe(true);
    expect(matchesPaymentFilter(notPaid, "not_paid")).toBe(true);
    expect(matchesPaymentFilter(paid, "paid")).toBe(true);
  });
});
