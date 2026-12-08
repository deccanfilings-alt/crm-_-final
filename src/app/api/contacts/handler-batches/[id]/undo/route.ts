// POST /api/contacts/handler-batches/:id/undo  (Team Leader and up)
// Puts every client in the batch back to the handler they had before it,
// except clients someone has changed since (those are kept and counted).
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { UUID_RE } from "@/lib/jobs/api";

type Params = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Params) {
  try {
    const ctx = await requireRole("admin");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid batch" }, { status: 400 });
    const { data, error } = await supabaseAdmin().rpc("undo_contact_handler_batch", {
      p_account: ctx.accountId,
      p_batch: id,
      p_actor: ctx.userId,
    });
    if (error) {
      if (error.code === "P0002") return NextResponse.json({ error: "Batch not found" }, { status: 404 });
      if (["PGRST202", "42883"].includes(error.code ?? "")) {
        return NextResponse.json({ error: "Bulk changes aren't set up yet (migration 093)." }, { status: 503 });
      }
      throw error;
    }
    return NextResponse.json(data);
  } catch (err) {
    return toErrorResponse(err);
  }
}
