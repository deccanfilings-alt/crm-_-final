// DELETE /api/email/mailboxes/:id   disconnect a mailbox (your own; owners: anyone's).
// The saved password is deleted. Client emails already on contacts stay.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { UUID_RE } from "@/lib/billing/api";
import { supabaseAdmin } from "@/lib/flows/admin-client";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const ctx = await requireRole("viewer");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    const admin = supabaseAdmin();
    const { data: box, error } = await admin
      .from("email_mailboxes")
      .select("id, user_id, email_address")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (error) return NextResponse.json({ error: "Couldn't load the mailbox" }, { status: 500 });
    if (!box) return NextResponse.json({ error: "Mailbox not found" }, { status: 404 });
    if (box.user_id !== ctx.userId && ctx.role !== "owner") {
      return NextResponse.json({ error: "Only the person who connected it, or an owner, can disconnect it." }, { status: 403 });
    }
    const { error: delErr } = await admin.from("email_mailboxes").delete().eq("id", id);
    if (delErr) return NextResponse.json({ error: "Couldn't disconnect the mailbox" }, { status: 500 });
    await admin.from("email_sync_state").delete().eq("account_id", ctx.accountId).eq("mailbox", box.email_address);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
