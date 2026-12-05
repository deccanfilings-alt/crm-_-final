// GET  /api/billing/receipts?status=issued|cancelled&q=&page=  the receipt list
// POST /api/billing/receipts  { lines: [{ invoice_id, amount }], date, mode, remark? }
//      "Make receipt": billing_create_receipt (migration 089) checks the
//      amounts against what's been paid and numbers it DF-RC-####.
import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { parseReceiptInput, receiptErrorResponse } from "@/lib/billing/receipts";

const PAGE_SIZE = 25;

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    const sp = new URL(request.url).searchParams;
    const status = ["issued", "cancelled"].includes(sp.get("status") ?? "") ? sp.get("status") : null;
    const q = (sp.get("q") ?? "").replace(/[%,()*"\\]/g, "").trim().slice(0, 100);
    const page = Math.max(1, Math.floor(Number(sp.get("page")) || 1));
    const start = (page - 1) * PAGE_SIZE;

    let query = ctx.supabase
      .from("receipts")
      .select(
        "id, receipt_number, receipt_date, contact_id, received_from, payment_mode, remark, amount, status, cancel_reason, created_at, " +
          "lines:receipt_lines(invoice_id, invoice_number, receipt_amount, position)",
        { count: "exact" },
      )
      .eq("account_id", ctx.accountId);
    if (status) query = query.eq("status", status);
    if (q) query = query.or(`receipt_number.ilike.%${q}%,received_from->>name.ilike.%${q}%,remark.ilike.%${q}%`);
    const { data, count, error } = await query
      .order("receipt_date", { ascending: false })
      .order("created_at", { ascending: false })
      .range(start, start + PAGE_SIZE - 1);
    if (error) return receiptErrorResponse(error, "load receipts");
    return NextResponse.json({ rows: data ?? [], total: count ?? 0, page, page_size: PAGE_SIZE });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("agent");
    const parsed = parseReceiptInput(await request.json().catch(() => null));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const { invoiceIds, amounts, date, mode, remark } = parsed.input;
    const { data: id, error } = await ctx.supabase.rpc("billing_create_receipt", {
      p_invoice_ids: invoiceIds,
      p_amounts: amounts,
      p_date: date,
      p_mode: mode,
      p_remark: remark,
    });
    if (error) return receiptErrorResponse(error, "make the receipt");
    const { data: receipt } = await ctx.supabase
      .from("receipts")
      .select("id, receipt_number, amount")
      .eq("id", id as string)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    return NextResponse.json({ receipt: receipt ?? { id } }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
