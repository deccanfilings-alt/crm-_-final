// PATCH /api/office-files/laptops/:id   (owners and Team Leaders)  { approved: boolean }
// Approve a paired laptop for office files, or take the approval back
// (connected laptops are cut within half a minute).
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { chatCaller } from "@/lib/team-chat/room-guard"
import { canApproveLaptops } from "@/lib/office/rules"
import { officeDbError } from "@/lib/office/server"

type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Ctx) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  if (!canApproveLaptops(caller.role)) {
    return NextResponse.json({ error: "Only owners and Team Leaders approve laptops." }, { status: 403 })
  }
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as { approved?: unknown }
  if (typeof body.approved !== "boolean") return NextResponse.json({ error: "approved required" }, { status: 400 })
  const change = body.approved
    ? { office_files_approved_at: new Date().toISOString(), office_files_approved_by: caller.userId }
    : { office_files_approved_at: null, office_files_approved_by: null }
  const { data, error } = await supabaseAdmin()
    .from("workspace_devices")
    .update(change)
    .eq("id", id)
    .eq("account_id", caller.accountId)
    .is("revoked_at", null)
    .select("id")
    .maybeSingle()
  if (error) return officeDbError(error, "save the approval")
  if (!data) return NextResponse.json({ error: "Laptop not found" }, { status: 404 })
  return NextResponse.json({ ok: true })
}
