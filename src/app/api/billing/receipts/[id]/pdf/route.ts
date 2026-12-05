// GET /api/billing/receipts/:id/pdf  the receipt as a print page
// (Print / Save PDF), for signed-in members of the account.
import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { UUID_RE } from "@/lib/billing/api";
import { buildReceiptDocument, renderReceiptHtml } from "@/lib/billing/receipt-document";
import { receiptErrorResponse } from "@/lib/billing/receipts";
import { getQuotationSettings } from "@/lib/quotations/settings";
import { resolveChatMediaLinkOrNull } from "@/lib/storage/chat-media-server";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole("viewer");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    const { data: receipt, error } = await ctx.supabase
      .from("receipts")
      .select("*, lines:receipt_lines(*)")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (error) return receiptErrorResponse(error, "load the receipt");
    if (!receipt) return NextResponse.json({ error: "Receipt not found" }, { status: 404 });

    const settings = await getQuotationSettings(ctx.supabase, ctx.accountId);
    const doc = buildReceiptDocument(receipt, settings);
    doc.from.logo_url = await resolveChatMediaLinkOrNull(doc.from.logo_url ?? null, ctx.accountId);
    return new Response(renderReceiptHtml(doc, { printBar: true }), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `inline; filename="${doc.number.replace(/[^\w.-]/g, "_")}.html"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
