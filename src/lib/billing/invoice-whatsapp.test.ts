import { describe, expect, it } from "vitest";
import { invoiceWhatsAppMessage } from "./invoice-whatsapp";

const base = { invoice_type: "tax_invoice", invoice_number: "DF-TI-0001", title: "GST Registration", client_name: "Ravi", company_name: "Deccan Filings", total_amount: 1770 };
const LINK = "https://crm.example/invoice/abc";

describe("invoiceWhatsAppMessage", () => {
  it("an unpaid tax invoice asks for payment (no thank-you)", () => {
    const m = invoiceWhatsAppMessage({ ...base, paid_amount: 0 }, LINK);
    expect(m).toContain("*INVOICE*");
    expect(m).toContain("Amount Payable: INR 1,770.00");
    expect(m).toContain(LINK);
    expect(m).not.toMatch(/thank you for your payment/i);
    expect(m).not.toContain("Balance Due: INR 0.00");
  });
  it("part paid shows what's paid and what's left", () => {
    const m = invoiceWhatsAppMessage({ ...base, paid_amount: "770" }, LINK);
    expect(m).toContain("Paid: INR 770.00");
    expect(m).toContain("Amount Payable: INR 1,000.00");
  });
  it("fully paid thanks the client", () => {
    const m = invoiceWhatsAppMessage({ ...base, paid_amount: 1770 }, LINK);
    expect(m).toMatch(/Thank you for your payment/);
    expect(m).toContain("Total Paid: INR 1,770.00");
    expect(m).toContain("Balance Due: INR 0.00");
  });
  it("old proformas keep their label", () => {
    expect(invoiceWhatsAppMessage({ ...base, invoice_type: "proforma", paid_amount: 0 }, LINK)).toContain("*PROFORMA INVOICE*");
  });
});
