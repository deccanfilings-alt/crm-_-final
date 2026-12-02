// GET /api/quotations/public/:token/document[?print=1]
// The quotation document for the client's link (same renderer as the
// staff PDF). ?print=1 adds the "Print / Save PDF" bar.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { getQuotationSettings } from "@/lib/quotations/settings";
import { buildQuotationDocument, renderQuotationDocumentHtml } from "@/lib/billing/quotation-document";
import { signQuotationDocumentMedia } from "@/lib/billing/quotation-document-media";

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    if (!/^[0-9a-f]{16,64}$/i.test(token)) return new NextResponse("Not found", { status: 404 });
    const admin = supabaseAdmin();
    const { data: quote, error } = await admin
      .from("quotations")
      .select("*, items:quotation_items(*), ledger_lines:quotation_ledger_lines(*)")
      .eq("public_token", token)
      .is("deleted_at", null)
      .maybeSingle();
    if (error || !quote) return new NextResponse("Quotation not found", { status: 404 });

    const settings = await getQuotationSettings(admin, quote.account_id);
    const print = new URL(request.url).searchParams.get("print") === "1";
    const doc = await signQuotationDocumentMedia(
      buildQuotationDocument(quote, settings),
      quote.account_id,
    );
    const html = renderQuotationDocumentHtml(doc, { printBar: print });
    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        // Only our own pages may embed it.
        "Content-Security-Policy": "frame-ancestors 'self'",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (err) {
    console.error("[quotations/public/document] error:", err);
    return new NextResponse("Something went wrong", { status: 500 });
  }
}
