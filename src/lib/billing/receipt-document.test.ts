import { describe, expect, it } from "vitest";
import { buildReceiptDocument, renderReceiptHtml } from "./receipt-document";

const receipt = {
  receipt_number: "DF-RC-1001",
  receipt_date: "2026-09-29",
  status: "issued",
  payment_mode: "Razorpay",
  remark: "ID T2609291139428988017227",
  amount: "1500.00",
  received_from: { name: "MOVERSGO LOGISTICS PACKERS", address: "Hyderabad", city: "Hyderabad", phone: "+919391122124", gstin: "36NDSPS8474J1Z4", pan: "NDSPS8474J" },
  issued_by: { name: "Deccan Filings", gstin: "36AAA", logo_url: "https://example.com/logo.png" },
  lines: [
    { invoice_number: "DF-TI-0002", invoice_date: "2026-09-30", invoice_amount: 500, receipt_amount: 500, due_amount: 0, position: 1 },
    { invoice_number: "DF-TI-0001", invoice_date: "2026-09-29", invoice_amount: "1000", receipt_amount: "1000", due_amount: "0", position: 0 },
  ],
};

describe("buildReceiptDocument", () => {
  it("maps the snapshot, amount in words and lines in order", () => {
    const d = buildReceiptDocument(receipt, { company_phone: "+91 40 1234", company_name: "Ignored" });
    expect(d.number).toBe("DF-RC-1001");
    expect(d.amount).toBe(1500);
    expect(d.words).toBe("One Thousand Five Hundred Rupees Only");
    expect(d.from).toMatchObject({ name: "Deccan Filings", gstin: "36AAA", phone: "+91 40 1234" });
    expect(d.to).toMatchObject({ name: "MOVERSGO LOGISTICS PACKERS", address: "Hyderabad, Hyderabad", pan: "NDSPS8474J" });
    expect(d.lines.map((l) => l.invoiceNumber)).toEqual(["DF-TI-0001", "DF-TI-0002"]);
    expect(d.lines[0].invoiceAmount).toBe(1000);
  });

  it("falls back to settings when the snapshot is empty", () => {
    const d = buildReceiptDocument({ ...receipt, issued_by: {}, received_from: {} }, { company_name: "DF", company_logo_url: "https://x/l.png" });
    expect(d.from.name).toBe("DF");
    expect(d.from.logo_url).toBe("https://x/l.png");
    expect(d.to.name).toBe("Client");
  });
});

describe("renderReceiptHtml", () => {
  it("has the sections of the office format", () => {
    const html = renderReceiptHtml(buildReceiptDocument(receipt), { printBar: true });
    for (const s of ["RECEIPT", "DF-RC-1001", "RECEIVED FROM", "RECEIPT DETAILS", "RECEIPT FOR", "Payment Mode", "Razorpay", "In Words", "₹1,500.00", "29/09/2026", "36NDSPS8474J1Z4", "Print / Save PDF"]) {
      expect(html).toContain(s);
    }
    expect(html).toContain('src="https://example.com/logo.png"');
    expect(html).not.toContain("CANCELLED");
  });

  it("escapes text and drops non-http logos", () => {
    const html = renderReceiptHtml(
      buildReceiptDocument({ ...receipt, remark: "<script>alert(1)</script>", issued_by: { name: "A&B", logo_url: "javascript:alert(1)" } }),
    );
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A&amp;B");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("Print / Save PDF");
  });

  it("marks a cancelled receipt", () => {
    const html = renderReceiptHtml(buildReceiptDocument({ ...receipt, status: "cancelled", cancel_reason: "Wrong amount" }));
    expect(html).toContain("CANCELLED");
    expect(html).toContain("Wrong amount");
  });
});
