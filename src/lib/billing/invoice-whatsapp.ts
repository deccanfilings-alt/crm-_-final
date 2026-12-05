// WhatsApp text for "Send via WhatsApp" on an invoice. Tax invoices are now
// also sent before payment, so the wording follows what's actually paid:
//   fully paid      -> thanks, total paid, balance 0
//   unpaid / part   -> amount due (and paid so far), link with bank + UPI QR

export interface InvoiceMessageInput {
  invoice_type: string | null;
  invoice_number: string;
  title?: string | null;
  client_name?: string | null;
  company_name?: string | null;
  total_amount?: number | string | null;
  paid_amount?: number | string | null;
}

const inr = (n: number) => `INR ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function invoiceWhatsAppMessage(inv: InvoiceMessageInput, link: string): string {
  const total = Number(inv.total_amount) || 0;
  const paid = Math.min(total, Number(inv.paid_amount) || 0);
  const due = Math.max(0, Math.round((total - paid) * 100) / 100);
  const label = inv.invoice_type === "proforma" ? "Proforma Invoice" : "Invoice";
  const company = inv.company_name || "Deccan Filings";
  const forWhat = inv.title ? ` for ${inv.title}` : "";
  const hello = `Hello ${inv.client_name || "Sir/Madam"},`;

  if (total > 0 && due <= 0.005) {
    return [
      `*${label.toUpperCase()}*`,
      "",
      hello,
      "",
      `Thank you for your payment! Here is your ${label} ${inv.invoice_number}${forWhat}.`,
      "",
      `Total Paid: ${inr(paid)}`,
      `Balance Due: ${inr(0)}`,
      "",
      `View & Download:`,
      link,
      "",
      `Thank you for choosing ${company}!`,
    ].join("\n");
  }
  return [
    `*${label.toUpperCase()}*`,
    "",
    hello,
    "",
    `Here is your ${label} ${inv.invoice_number}${forWhat}.`,
    "",
    ...(paid > 0 ? [`Invoice Total: ${inr(total)}`, `Paid: ${inr(paid)}`] : []),
    `Amount Payable: ${inr(due)}`,
    "",
    "You can view bank details and pay instantly via UPI QR Code here:",
    link,
    "",
    "Regards,",
    company,
  ].join("\n");
}
