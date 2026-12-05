// ============================================================
// Quotation document (print / PDF and the client's public link).
// One renderer so the PDF and the public page always match.
//
//   QUOTATION · Quotation No / Date / Valid Until · logo
//   ISSUED BY | BILLED TO
//   # · Particulars · Description · SAC · Qty · Rate · Discount · GST · Amount
//   UPI QR + bank details | Net Total, CGST/SGST or IGST, ledger lines,
//                           Discount, Round Off, Grand Total
//   Amount in words · Notes · Terms · stamp + Authorized Signature
// ============================================================

import { amountInWords } from "./calc";

type Num = number | string | null | undefined;
const n = (v: Num) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

export interface DocParty {
  name: string;
  contact_name?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  gstin?: string | null;
  pan?: string | null;
  cin?: string | null;
  logo_url?: string | null;
}

export type DocumentKind = "quotation" | "proforma" | "tax_invoice";

export interface QuotationDocument {
  kind: DocumentKind;
  number: string;
  revision: number;
  status: string;
  date: string | null;
  validUntil: string | null;
  /** Invoices: due date, payment so far and what is left. */
  dueDate: string | null;
  paid: number;
  balance: number;
  payment: { method: string | null; reference: string | null; paidAt: string | null } | null;
  subject: string | null;
  from: DocParty;
  to: DocParty;
  placeOfSupply: string | null;
  items: Array<{
    title: string;
    description: string | null;
    service: string | null;
    sac: string | null;
    qty: number;
    rate: number;
    amount: number;
    discount: number;
    discountLabel: string | null;
    gstRate: number;
    taxable: number;
    tax: number;
    lineTotal: number;
  }>;
  show: { sac: boolean; qty: boolean; discount: boolean; service: boolean };
  totals: {
    net: number;
    cgst: number;
    sgst: number;
    igst: number;
    ledgers: Array<{ name: string; amount: number }>;
    docDiscount: number;
    roundOff: number;
    grand: number;
    words: string;
  };
  taxed: boolean;
  bank: { name: string | null; accountNo: string | null; ifsc: string | null; holder: string | null; upiId: string | null };
  upiQrUrl: string | null;
  notes: string | null;
  terms: string | null;
  stampUrl: string | null;
  signatureUrl: string | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Works for a quotation row or an invoice row (proforma / tax invoice). */
export function buildQuotationDocument(quote: any, settings: any): QuotationDocument {
  const kind: DocumentKind = quote.invoice_type === "tax_invoice" ? "tax_invoice" : quote.invoice_type === "proforma" ? "proforma" : "quotation";
  const isInvoice = kind !== "quotation";
  // Invoices carry their own bank snapshot; quotations use current settings.
  const bankSrc = isInvoice && (quote.bank_account_no || quote.upi_id) ? quote : settings;
  const bf = (quote.billed_from ?? {}) as DocParty;
  const bt = (quote.billed_to ?? {}) as DocParty;
  const from: DocParty = {
    name: bf.name || quote.company_name || settings?.company_name || "Company",
    address: bf.address ?? quote.company_address ?? settings?.company_address ?? null,
    state: bf.state ?? settings?.company_state ?? null,
    phone: bf.phone ?? quote.company_phone ?? settings?.company_phone ?? null,
    email: bf.email ?? quote.company_email ?? settings?.company_email ?? null,
    website: bf.website ?? quote.company_website ?? settings?.company_website ?? null,
    gstin: bf.gstin ?? quote.gstin ?? settings?.gstin ?? null,
    pan: bf.pan ?? quote.pan ?? settings?.pan ?? null,
    cin: bf.cin ?? null,
    logo_url: bf.logo_url ?? quote.company_logo_url ?? settings?.company_logo_url ?? null,
  };
  const to: DocParty = {
    name: bt.name || quote.client_company || quote.client_name || "Client",
    contact_name: bt.contact_name ?? (quote.client_company && quote.client_name !== quote.client_company ? quote.client_name : null),
    address: bt.address ?? (bt.name ? null : quote.client_address) ?? null,
    city: bt.city ?? null,
    state: bt.state ?? null,
    pincode: bt.pincode ?? null,
    phone: bt.phone ?? quote.client_phone ?? null,
    email: bt.email ?? quote.client_email ?? null,
    gstin: bt.gstin ?? quote.client_gstin ?? null,
    pan: bt.pan ?? null,
    cin: bt.cin ?? null,
  };

  const taxed = quote.tax_type !== "none";
  const items = [...(quote.items ?? [])]
    .sort((a: any, b: any) => n(a.position) - n(b.position))
    .map((it: any) => {
      const qty = n(it.quantity) || 1;
      const rate = n(it.unit_price);
      const amount = Math.round(qty * rate * 100) / 100;
      const taxable = it.taxable_amount != null ? n(it.taxable_amount) : n(it.total) || amount;
      const discount = Math.max(0, Math.round((amount - taxable) * 100) / 100);
      const gstRate = taxed ? n(it.gst_rate ?? it.tax_rate) : 0;
      const tax = it.tax_amount != null ? n(it.tax_amount) : Math.round(taxable * gstRate) / 100;
      return {
        title: String(it.title ?? ""),
        description: it.description || null,
        service: it.service_name || null,
        sac: it.sac_code || null,
        qty,
        rate,
        amount,
        discount,
        discountLabel: discount > 0 ? (it.discount_type === "PERCENT" ? `${n(it.discount_value)}%` : null) : null,
        gstRate,
        taxable,
        tax,
        lineTotal: it.line_total != null ? n(it.line_total) : taxable + tax,
      };
    });

  // Old quotations stored a single tax line: split it CGST + SGST.
  let cgst = n(quote.cgst_amount);
  let sgst = n(quote.sgst_amount);
  const igst = n(quote.igst_amount);
  if (taxed && !cgst && !sgst && !igst && n(quote.tax_amount)) {
    cgst = Math.round((n(quote.tax_amount) / 2) * 100) / 100;
    sgst = Math.round((n(quote.tax_amount) - cgst) * 100) / 100;
  }
  const grand = n(quote.total_amount);
  const paid = isInvoice ? n(quote.paid_amount) : 0;
  const balance = isInvoice ? Math.max(0, Math.round((grand - paid) * 100) / 100) : grand;
  const upiId = bankSrc?.upi_id || null;
  // QR asks for what is still payable.
  const qrAmount = isInvoice ? balance : grand;

  return {
    kind,
    number: isInvoice ? quote.invoice_number : quote.quote_number,
    revision: n(quote.revision),
    status: quote.status,
    date: quote.issue_date ?? null,
    validUntil: isInvoice ? null : quote.valid_until ?? null,
    dueDate: isInvoice ? quote.due_date ?? null : null,
    paid,
    balance,
    payment:
      isInvoice && paid > 0
        ? { method: quote.payment_method ?? null, reference: quote.payment_reference ?? null, paidAt: quote.paid_at ?? null }
        : null,
    subject: quote.title || null,
    from,
    to,
    placeOfSupply: quote.place_of_supply ?? to.state ?? null,
    items,
    show: {
      sac: items.some((i) => i.sac),
      qty: items.some((i) => i.qty !== 1),
      discount: items.some((i) => i.discount > 0),
      service: items.some((i) => i.service),
    },
    totals: {
      net: n(quote.subtotal),
      cgst,
      sgst,
      igst,
      ledgers: [...(quote.ledger_lines ?? [])]
        .sort((a: any, b: any) => n(a.position) - n(b.position))
        .map((l: any) => ({ name: String(l.ledger_name ?? "Ledger"), amount: n(l.amount) })),
      docDiscount: n(quote.discount_amount),
      roundOff: n(quote.round_off),
      grand,
      words: amountInWords(grand),
    },
    taxed,
    bank: {
      name: bankSrc?.bank_name || null,
      accountNo: bankSrc?.bank_account_no || null,
      ifsc: bankSrc?.bank_ifsc || null,
      holder: bankSrc?.bank_beneficiary_name || null,
      upiId,
    },
    // Nothing left to pay -> no QR.
    upiQrUrl:
      qrAmount <= 0
        ? null
        : bankSrc?.upi_qr_url ||
          (upiId
            ? `https://quickchart.io/qr?size=150&text=${encodeURIComponent(
                `upi://pay?pa=${upiId}&pn=${from.name}&am=${qrAmount.toFixed(2)}&cu=INR&tn=${isInvoice ? quote.invoice_number : quote.quote_number}`,
              )}`
            : null),
    notes: quote.notes || null,
    terms: quote.terms || settings?.default_terms || null,
    stampUrl: quote.stamp_url || settings?.stamp_url || null,
    signatureUrl: quote.signature_url || settings?.signature_url || null,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// ------------------------------------------------------------
// HTML
// ------------------------------------------------------------
export function escapeHtml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
const e = escapeHtml;
const money = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "");
const safeUrl = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? e(u) : null);
const nl2br = (s: string) => e(s).replace(/\n/g, "<br>");

export interface RenderOptions {
  /** Show the "Print / Save PDF" bar (stand-alone page). */
  printBar?: boolean;
}

export function renderQuotationDocumentHtml(doc: QuotationDocument, opts: RenderOptions = {}): string {
  // Layout follows the office invoice format (INV24726-27): centred title;
  // number/dates left, logo right; ISSUED BY | BILLED TO; black-header item
  // table; UPI QR + bank details | totals box with the amount in words;
  // company name, stamp and signature at the foot.
  const to = doc.to;
  const from = doc.from;
  const cols = doc.show;
  const inr = (v: number) => `INR ${money(v)}`;
  const isQuote = doc.kind === "quotation";
  const noun = isQuote ? "Quotation" : "Invoice";
  // Office format: tax invoices are titled plain "INVOICE".
  const title = doc.kind === "tax_invoice" ? "INVOICE" : doc.kind === "proforma" ? "PROFORMA INVOICE" : "QUOTATION";
  const docName = doc.kind === "tax_invoice" ? "Invoice" : doc.kind === "proforma" ? "Proforma Invoice" : "Quotation";

  const head = [
    `<th class="c" style="width:34px">#</th>`,
    `<th>Service Name</th>`,
    `<th>Description</th>`,
    cols.sac ? `<th style="width:70px">SAC</th>` : "",
    cols.qty ? `<th class="r" style="width:44px">Qty</th>` : "",
    `<th style="width:110px">${cols.qty ? "Rate" : "Amount"} ( INR )</th>`,
    cols.discount ? `<th class="r" style="width:90px">Discount</th>` : "",
    doc.taxed ? `<th class="c" style="width:70px">Tax<br>Percent</th>` : "",
    `<th class="r" style="width:120px">Sub Total ( INR )</th>`,
  ].join("");

  const body = doc.items
    .map(
      (it, i) => `<tr>
      <td class="c">${i + 1}</td>
      <td class="strong">${e(it.title)}${it.service && it.service !== it.title ? `<div class="small muted" style="font-weight:400">${e(it.service)}</div>` : ""}</td>
      <td>${it.description ? nl2br(it.description) : ""}</td>
      ${cols.sac ? `<td class="small">${e(it.sac ?? "")}</td>` : ""}
      ${cols.qty ? `<td class="r">${it.qty}</td>` : ""}
      <td>${inr(it.rate)}</td>
      ${cols.discount ? `<td class="r">${it.discount ? `${inr(it.discount)}${it.discountLabel ? `<div class="small muted">(${e(it.discountLabel)})</div>` : ""}` : "—"}</td>` : ""}
      ${doc.taxed ? `<td class="c">${it.gstRate} %</td>` : ""}
      <td class="r strong">${inr(doc.taxed ? it.taxable : it.lineTotal)}</td>
    </tr>`,
    )
    .join("");

  const t = doc.totals;
  const row = (k: string, v: string, cls = "") => `<tr${cls ? ` class="${cls}"` : ""}><td>${e(k)} :</td><td class="r strong">${v}</td></tr>`;
  const showBalance = !isQuote && doc.status !== "cancelled";
  const totalRows = [
    row("Net Total", inr(t.net)),
    doc.taxed && t.igst ? row("IGST", inr(t.igst)) : "",
    doc.taxed && !t.igst ? row("CGST", inr(t.cgst)) + row("SGST", inr(t.sgst)) : "",
    ...t.ledgers.map((l) => row(l.name, inr(l.amount))),
    row("Discount", inr(t.docDiscount)),
    row("Round Off", `${t.roundOff > 0 ? "+" : ""}${inr(t.roundOff)}`),
    row("Grand Total", inr(t.grand), "grand"),
    !isQuote && doc.paid > 0 ? row("Paid", inr(doc.paid), "sep") : "",
    showBalance ? row("Remaining Amount", inr(doc.balance), doc.paid > 0 ? "" : "sep") : "",
  ].join("");

  const bank = doc.bank;
  const hasBank = bank.name || bank.accountNo || bank.ifsc || bank.upiId;
  const qr = safeUrl(doc.upiQrUrl);
  const logo = safeUrl(from.logo_url);
  const stamp = safeUrl(doc.stampUrl);
  const signature = safeUrl(doc.signatureUrl);
  const watermark = doc.status === "cancelled" ? "CANCELLED" : doc.status === "draft" ? "DRAFT" : null;
  const paidStamp = !isQuote && doc.status === "paid";
  const toAddress = [to.address, to.city, to.state, to.pincode].filter(Boolean).join(", ");
  const fromAddress = [from.address, from.state].filter(Boolean).join(", ");

  const meta = [
    [`${noun} No.`, `${e(doc.number)}${doc.revision > 0 ? ` <span style="color:#b45309">(Rev ${doc.revision})</span>` : ""}`],
    [`${noun} Date`, dmy(doc.date)],
    ["Valid Until", dmy(doc.validUntil)],
    ["Due Date", dmy(doc.dueDate)],
    ["Place of Supply", e(doc.placeOfSupply ?? "")],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><td class="mk">${e(k)}</td><td>${v}</td></tr>`)
    .join("");

  const party = (rows: Array<[string, string | null | undefined]>) =>
    rows
      .filter(([, v]) => v)
      .map(([k, v]) => `<tr><td class="pk">${e(k)}</td><td>${e(v)}</td></tr>`)
      .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(docName)} ${e(doc.number)} - ${e(from.name)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: Inter, "Segoe UI", Roboto, Arial, sans-serif; color: #1f2937; background: #fff; margin: 0; padding: 24px; font-size: 12.5px; line-height: 1.5; }
  .page { max-width: 820px; margin: 0 auto; position: relative; }
  table { width: 100%; border-collapse: collapse; }
  .r { text-align: right; } .c { text-align: center; }
  .muted { color: #6b7280; } .small { font-size: 11px; } .strong { font-weight: 600; }
  h1 { text-align: center; margin: 0 0 10px; font-size: 20px; font-weight: 700; letter-spacing: .02em; color: #111827; }
  .mk { color: #374151; width: 108px; padding: 2px 0; }
  .rule { border: 0; border-top: 2px solid #111827; margin: 10px 0 18px; }
  .cols > tbody > tr > td { vertical-align: top; }
  .ph { font-size: 14px; font-weight: 700; color: #111827; padding-bottom: 6px; border-bottom: 1.5px solid #111827; margin-bottom: 8px; }
  .pk { font-weight: 600; color: #4b5563; width: 108px; padding: 3px 8px 3px 0; vertical-align: top; white-space: nowrap; }
  .cols td td { padding-top: 3px; padding-bottom: 3px; vertical-align: top; }
  .items { margin-top: 18px; }
  .items th { background: #000; color: #fff; font-weight: 600; text-align: left; padding: 8px; font-size: 12px; line-height: 1.25; }
  .items th.r { text-align: right; } .items th.c { text-align: center; }
  .items td { padding: 9px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  .bottom { margin-top: 16px; } .bottom > tbody > tr > td { vertical-align: top; }
  .bank td { padding: 2px 0; } .bank .bk { font-weight: 600; color: #111827; white-space: nowrap; padding-right: 6px; }
  .tbox { border: 1px solid #e5e7eb; border-radius: 6px; padding: 10px 14px; }
  .tbox td { padding: 4px 0; color: #4b5563; } .tbox td.r { color: #111827; }
  .tbox .grand td { border-top: 1px solid #e5e7eb; padding-top: 8px; font-weight: 700; color: #111827; }
  .tbox .sep td { border-top: 1px solid #e5e7eb; padding-top: 8px; }
  .words { text-align: right; font-size: 10.5px; color: #4b5563; margin-top: 2px; }
  .section { margin-top: 14px; } .section h3 { font-size: 11px; letter-spacing: .06em; color: #4b5563; margin: 0 0 4px; }
  .foot { margin-top: 70px; border-top: 1.5px solid #d1d5db; padding-top: 12px; text-align: right; }
  .foot .co { font-weight: 700; color: #111827; max-width: 200px; margin-left: auto; }
  .foot .imgs { min-height: 70px; margin: 10px 0 6px; display: flex; justify-content: flex-end; align-items: flex-end; gap: 40px; }
  .foot img { max-height: 70px; max-width: 160px; }
  .paid { position: absolute; top: 40px; left: 300px; border: 3px solid #16a34a; color: #16a34a; font-size: 26px; font-weight: 800; letter-spacing: .12em; padding: 4px 14px; border-radius: 6px; transform: rotate(-8deg); opacity: .85; }
  .watermark { position: absolute; top: 280px; left: 0; right: 0; text-align: center; font-size: 96px; font-weight: 800; color: rgba(220, 38, 38, .08); transform: rotate(-20deg); pointer-events: none; }
  .bar { max-width: 820px; margin: 0 auto 16px; display: flex; justify-content: space-between; align-items: center; background: #f3f4f6; border: 1px solid #d1d5db; border-radius: 6px; padding: 10px 14px; }
  .bar button { background: #111827; color: #fff; border: 0; border-radius: 5px; padding: 7px 16px; font-weight: 600; cursor: pointer; }
  @media print { body { padding: 0; } .bar { display: none !important; } .items th { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  @media (max-width: 640px) { body { padding: 12px; } .cols > tbody > tr > td, .bottom > tbody > tr > td { display: block; width: 100% !important; padding: 0 0 12px !important; } }
</style>
</head>
<body>
${opts.printBar ? `<div class="bar"><strong>${e(docName)} ${e(doc.number)}</strong><button onclick="window.print()">Print / Save PDF</button></div>` : ""}
<div class="page">
  ${watermark ? `<div class="watermark">${watermark}</div>` : ""}
  ${paidStamp ? `<div class="paid">PAID</div>` : ""}
  <h1>${title}</h1>
  <table><tr>
    <td style="vertical-align:top"><table style="width:auto">${meta}</table></td>
    <td style="vertical-align:top;text-align:right">${logo ? `<img src="${logo}" alt="" style="max-height:64px;max-width:200px">` : ""}</td>
  </tr></table>
  <hr class="rule">

  ${doc.subject ? `<div style="margin:-6px 0 14px"><span class="muted">Subject:</span> <span class="strong">${e(doc.subject)}</span></div>` : ""}

  <table class="cols"><tr>
    <td style="width:45%;padding-right:20px">
      <div class="ph">ISSUED BY</div>
      <table>${party([
        ["Billed From", from.name],
        ["Address", fromAddress],
        ["Phone No.", from.phone],
        ["Email ID", from.email],
        ["GST IN", from.gstin],
        ["PAN", from.pan],
        ["CIN", from.cin],
      ])}</table>
    </td>
    <td style="width:10%"></td>
    <td style="width:45%">
      <div class="ph">BILLED TO</div>
      <table>${party([
        ["Billed To", to.name],
        ["Attn", to.contact_name],
        ["Address", toAddress],
        ["Phone No.", to.phone],
        ["Email ID", to.email],
        ["GST IN", to.gstin],
        ["PAN", to.pan],
        ["CIN", to.cin],
      ])}</table>
    </td>
  </tr></table>

  <table class="items"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>

  <table class="bottom"><tr>
    <td style="width:62%;padding-right:18px">
      ${
        hasBank
          ? `<table><tr>
        ${qr ? `<td style="width:118px;vertical-align:top"><img src="${qr}" alt="UPI QR" style="width:104px;height:104px"><div class="small strong muted c" style="margin-top:2px">UPI scan to pay</div></td>` : ""}
        <td style="vertical-align:top"><table class="bank">${[
          ["Bank Name", bank.name],
          ["Bank A/c No", bank.accountNo],
          ["IFSC Code", bank.ifsc],
          ["UPI Id", bank.upiId],
          ["Name", bank.holder],
        ]
          .filter(([, v]) => v)
          .map(([k, v]) => `<tr><td><span class="bk">${e(k)} :</span> ${e(v)}</td></tr>`)
          .join("")}</table></td>
      </tr></table>`
          : ""
      }
    </td>
    <td style="width:38%">
      <div class="tbox">
        <table>${totalRows}</table>
        <div class="words">${e(t.words)}</div>
      </div>
    </td>
  </tr></table>

  ${
    doc.payment
      ? `<div class="small" style="margin-top:10px"><span class="muted">Payment received:</span> ${inr(doc.paid)}${
          doc.payment.method ? ` via ${e(doc.payment.method.replace("_", " ").toUpperCase())}` : ""
        }${doc.payment.reference ? ` · Ref ${e(doc.payment.reference)}` : ""}${doc.payment.paidAt ? ` · ${dmy(doc.payment.paidAt)}` : ""}</div>`
      : ""
  }
  ${doc.notes ? `<div class="section"><h3>NOTES</h3><div>${nl2br(doc.notes)}</div></div>` : ""}
  ${doc.terms ? `<div class="section"><h3>TERMS &amp; CONDITIONS</h3><div class="small">${nl2br(doc.terms)}</div></div>` : ""}
  ${
    doc.kind === "tax_invoice"
      ? `<div class="section small"><span class="strong">Declaration:</span> Certified that the particulars given above are true and correct and the amount indicated represents the price actually charged.</div>`
      : doc.kind === "proforma"
        ? `<div class="section small muted">This is a proforma invoice for advance payment. The tax invoice is issued once payment is received.</div>`
        : ""
  }

  <div class="foot">
    <div class="co">${e(from.name)}</div>
    <div class="imgs">${stamp ? `<img src="${stamp}" alt="Stamp">` : ""}${signature ? `<img src="${signature}" alt="Signature">` : ""}</div>
    <div>Authorized Signature</div>
  </div>
</div>
</body>
</html>`;
}
