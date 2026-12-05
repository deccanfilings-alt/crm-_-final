// ============================================================
// Receipt document (print / Save as PDF), in the office format:
//
//   logo · company name, address, GSTIN, PAN, phone, email | RECEIPT  No
//   RECEIVED FROM (name, address, phone, GSTIN, PAN) |
//   RECEIPT DETAILS (date, payment mode, remark, in words) + amount box
//   RECEIPT FOR: # · INV NO. · INV DATE · INV AMOUNT · RECEIPT AMOUNT · DUE AMOUNT
// ============================================================

import { amountInWords } from "./calc";
import { escapeHtml as e } from "./quotation-document";

export interface ReceiptParty {
  name?: string | null;
  contact_name?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  pan?: string | null;
  logo_url?: string | null;
}

export interface ReceiptDocument {
  number: string;
  date: string;
  status: "issued" | "cancelled";
  cancelReason: string | null;
  mode: string;
  remark: string | null;
  amount: number;
  words: string;
  from: ReceiptParty;
  to: ReceiptParty;
  lines: Array<{ invoiceNumber: string; invoiceDate: string | null; invoiceAmount: number; receiptAmount: number; dueAmount: number }>;
}

const num = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
/** From a receipts row (with lines) and the account's quotation settings (fallbacks for the issuer). */
export function buildReceiptDocument(receipt: any, settings: any = null): ReceiptDocument {
  const by = (receipt.issued_by ?? {}) as ReceiptParty;
  const rf = (receipt.received_from ?? {}) as ReceiptParty;
  const amount = num(receipt.amount);
  return {
    number: String(receipt.receipt_number ?? ""),
    date: String(receipt.receipt_date ?? ""),
    status: receipt.status === "cancelled" ? "cancelled" : "issued",
    cancelReason: receipt.cancel_reason ?? null,
    mode: String(receipt.payment_mode ?? ""),
    remark: receipt.remark ?? null,
    amount,
    words: amountInWords(amount),
    from: {
      name: by.name || settings?.company_name || "Company",
      address: by.address ?? settings?.company_address ?? null,
      state: by.state ?? settings?.company_state ?? null,
      phone: by.phone ?? settings?.company_phone ?? null,
      email: by.email ?? settings?.company_email ?? null,
      gstin: by.gstin ?? settings?.gstin ?? null,
      pan: by.pan ?? settings?.pan ?? null,
      logo_url: by.logo_url ?? settings?.company_logo_url ?? null,
    },
    to: {
      name: rf.name || "Client",
      contact_name: rf.contact_name ?? null,
      address: [rf.address, rf.city, rf.state, rf.pincode].filter(Boolean).join(", ") || null,
      phone: rf.phone ?? null,
      email: rf.email ?? null,
      gstin: rf.gstin ?? null,
      pan: rf.pan ?? null,
    },
    lines: [...(receipt.lines ?? [])]
      .sort((a: any, b: any) => num(a.position) - num(b.position))
      .map((l: any) => ({
        invoiceNumber: String(l.invoice_number ?? ""),
        invoiceDate: l.invoice_date ?? null,
        invoiceAmount: num(l.invoice_amount),
        receiptAmount: num(l.receipt_amount),
        dueAmount: num(l.due_amount),
      })),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const money = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "");
const safeUrl = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? e(u) : null);

function rows(list: Array<[string, string | null | undefined]>): string {
  return list
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><td class="k">${e(k)}</td><td>${e(v)}</td></tr>`)
    .join("");
}

export function renderReceiptHtml(doc: ReceiptDocument, opts: { printBar?: boolean } = {}): string {
  const f = doc.from;
  const logo = safeUrl(f.logo_url);
  const fromAddress = [f.address, f.state].filter(Boolean).join(", ");
  const cancelled = doc.status === "cancelled";
  const lines = doc.lines
    .map(
      (l, i) => `<tr>
      <td class="c">${i + 1}</td>
      <td class="strong">${e(l.invoiceNumber)}</td>
      <td>${dmy(l.invoiceDate)}</td>
      <td class="r">₹${money(l.invoiceAmount)}</td>
      <td class="r strong">₹${money(l.receiptAmount)}</td>
      <td class="r">₹${money(l.dueAmount)}</td>
    </tr>`,
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Receipt ${e(doc.number)} - ${e(f.name)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, "Segoe UI", Roboto, sans-serif; color: #111827; background: #fff; margin: 0; padding: 24px; font-size: 12.5px; line-height: 1.45; }
  .page { max-width: 820px; margin: 0 auto; position: relative; }
  table { width: 100%; border-collapse: collapse; }
  .k { color: #6b7280; width: 110px; vertical-align: top; padding: 2px 8px 2px 0; }
  .r { text-align: right; } .c { text-align: center; } .strong { font-weight: 600; } .muted { color: #6b7280; }
  .head td { vertical-align: top; }
  .co { font-size: 17px; font-weight: 700; margin-bottom: 2px; }
  .title { font-size: 26px; font-weight: 800; letter-spacing: .12em; }
  .no { margin-top: 4px; font-size: 13px; }
  .rule { border: 0; border-top: 2px solid #111827; margin: 14px 0; }
  .boxes > tbody > tr > td { width: 50%; vertical-align: top; border: 1px solid #e5e7eb; padding: 10px 12px; }
  .label { font-size: 10.5px; font-weight: 700; letter-spacing: .08em; color: #6b7280; margin-bottom: 6px; }
  .amount { margin-top: 10px; background: #111827; color: #fff; border-radius: 6px; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center; }
  .amount span { font-size: 11px; letter-spacing: .08em; opacity: .8; } .amount b { font-size: 20px; }
  .for { margin-top: 18px; }
  .for th { background: #f3f4f6; font-size: 10.5px; text-transform: uppercase; letter-spacing: .04em; color: #374151; text-align: left; padding: 7px 8px; border-bottom: 1px solid #d1d5db; }
  .for th.r { text-align: right; } .for th.c { text-align: center; }
  .for td { padding: 8px; border-bottom: 1px solid #e5e7eb; }
  .total td { font-weight: 700; border-top: 2px solid #111827; border-bottom: 0; }
  .foot { margin-top: 28px; display: flex; justify-content: space-between; align-items: flex-end; }
  .sign { text-align: right; } .sign .line { margin-top: 40px; border-top: 1px solid #9ca3af; padding-top: 4px; min-width: 180px; }
  .watermark { position: absolute; top: 260px; left: 0; right: 0; text-align: center; font-size: 96px; font-weight: 800; color: rgba(220, 38, 38, .1); transform: rotate(-20deg); pointer-events: none; }
  .bar { max-width: 820px; margin: 0 auto 16px; display: flex; justify-content: space-between; align-items: center; background: #f3f4f6; border: 1px solid #d1d5db; border-radius: 6px; padding: 10px 14px; }
  .bar button { background: #111827; color: #fff; border: 0; border-radius: 5px; padding: 7px 16px; font-weight: 600; cursor: pointer; }
  @media print { body { padding: 0; } .bar { display: none !important; } .amount { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  @media (max-width: 640px) { body { padding: 12px; } .boxes > tbody > tr > td { display: block; width: 100%; } }
</style>
</head>
<body>
${opts.printBar ? `<div class="bar"><strong>Receipt ${e(doc.number)}</strong><button onclick="window.print()">Print / Save PDF</button></div>` : ""}
<div class="page">
  ${cancelled ? `<div class="watermark">CANCELLED</div>` : ""}
  <table class="head"><tr>
    <td>
      ${logo ? `<img src="${logo}" alt="" style="max-height:64px;max-width:200px;margin-bottom:8px"><br>` : ""}
      <div class="co">${e(f.name)}</div>
      ${fromAddress ? `<div>${e(fromAddress)}</div>` : ""}
      ${f.gstin ? `<div><span class="muted">GSTIN:</span> ${e(f.gstin)}</div>` : ""}
      ${f.pan ? `<div><span class="muted">PAN:</span> ${e(f.pan)}</div>` : ""}
      ${f.phone ? `<div><span class="muted">Phone:</span> ${e(f.phone)}</div>` : ""}
      ${f.email ? `<div><span class="muted">Email:</span> ${e(f.email)}</div>` : ""}
    </td>
    <td class="r" style="width:240px">
      <div class="title">RECEIPT</div>
      <div class="no">No. <span class="strong">${e(doc.number)}</span></div>
    </td>
  </tr></table>
  <hr class="rule">

  <table class="boxes"><tr>
    <td>
      <div class="label">RECEIVED FROM</div>
      <table>${rows([
        ["Name", doc.to.name],
        ["Attn", doc.to.contact_name],
        ["Address", doc.to.address],
        ["Phone", doc.to.phone],
        ["GSTIN", doc.to.gstin],
        ["PAN", doc.to.pan],
      ])}</table>
    </td>
    <td>
      <div class="label">RECEIPT DETAILS</div>
      <table>${rows([
        ["Date", dmy(doc.date)],
        ["Payment Mode", doc.mode],
        ["Remark", doc.remark],
        ["In Words", doc.words],
      ])}</table>
      <div class="amount"><span>AMOUNT RECEIVED</span><b>₹${money(doc.amount)}</b></div>
    </td>
  </tr></table>

  <div class="label" style="margin-top:18px">RECEIPT FOR</div>
  <table class="for">
    <thead><tr>
      <th class="c" style="width:32px">#</th><th>Inv No.</th><th>Inv Date</th>
      <th class="r">Inv Amount</th><th class="r">Receipt Amount</th><th class="r">Due Amount</th>
    </tr></thead>
    <tbody>${lines}
      <tr class="total"><td></td><td colspan="3">Total</td><td class="r">₹${money(doc.amount)}</td><td></td></tr>
    </tbody>
  </table>

  ${cancelled ? `<p style="margin-top:14px;color:#b91c1c"><strong>Cancelled.</strong> ${e(doc.cancelReason ?? "")}</p>` : ""}

  <div class="foot">
    <div class="muted" style="font-size:11px">This is a computer-generated receipt.</div>
    <div class="sign"><div class="line">For ${e(f.name)}<br><span class="muted">Authorised Signatory</span></div></div>
  </div>
</div>
</body>
</html>`;
}
