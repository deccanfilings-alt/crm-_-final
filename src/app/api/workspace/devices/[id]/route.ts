// DELETE /api/workspace/devices/:id  revoke a device (your own, or any
// in the account for Team Leader / owner). The app has to be paired again.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { UUID_RE } from "@/lib/jobs/api";
import { workspaceDbError } from "@/lib/workspace/http";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole("viewer");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid device" }, { status: 400 });

    const admin = supabaseAdmin();
    const { data: device, error } = await admin
      .from("workspace_devices")
      .select("id, user_id, account_id, revoked_at")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (error) return workspaceDbError(error, "load the device");
    if (!device) return NextResponse.json({ error: "Device not found" }, { status: 404 });
    if (device.user_id !== ctx.userId && !hasMinRole(ctx.role, "admin")) {
      return NextResponse.json({ error: "Only a Team Leader or the owner can revoke someone else's device" }, { status: 403 });
    }
    if (device.revoked_at) return NextResponse.json({ ok: true, already: true });

    const { error: upErr } = await admin
      .from("workspace_devices")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", id)
      .eq("account_id", ctx.accountId);
    if (upErr) return workspaceDbError(upErr, "revoke the device");
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
