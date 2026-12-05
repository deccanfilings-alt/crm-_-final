// POST /api/billing/receipts/:id/cancel  { reason }  (Team Member and up)
// Receipts are cancelled, never deleted, so the DF-RC series has no gaps.
// A cancelled receipt's amount can be receipted again.
import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { UUID_RE } from "@/lib/billing/api";
import { receiptErrorResponse } from "@/lib/billing/receipts";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole("agent");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
    if (!reason) return NextResponse.json({ error: "Give a reason for cancelling" }, { status: 400 });
    const { error } = await ctx.supabase.rpc("billing_cancel_receipt", { p_id: id, p_reason: reason });
    if (error) return receiptErrorResponse(error, "cancel the receipt");
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
