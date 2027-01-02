// PATCH /api/office-files/laptops   (owners and Team Leaders)
//   { ids: string[], approved: boolean }  ->  { ok, changed }
// "Approve selected": approve (or take back) several paired computers at
// once. Owners' own computers never need approval, so they're left alone.
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { chatCaller } from "@/lib/team-chat/room-guard"
import { MAX_BULK, canApproveLaptops } from "@/lib/office/rules"
import { officeDbError } from "@/lib/office/server"
import { approvalChange } from "./shared"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function PATCH(request: Request) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  if (!canApproveLaptops(caller.role)) {
    return NextResponse.json({ error: "Only owners and Team Leaders approve computers." }, { status: 403 })
  }
  const body = (await request.json().catch(() => ({}))) as { ids?: unknown; approved?: unknown }
  if (typeof body.approved !== "boolean") return NextResponse.json({ error: "approved required" }, { status: 400 })
  const ids = Array.isArray(body.ids) ? Array.from(new Set(body.ids.filter((x): x is string => typeof x === "string" && UUID.test(x)))) : []
  if (!ids.length) return NextResponse.json({ error: "Pick at least one computer" }, { status: 400 })
  if (ids.length > MAX_BULK) return NextResponse.json({ error: `At most ${MAX_BULK} at once` }, { status: 400 })

  const { data, error } = await supabaseAdmin()
    .from("workspace_devices")
    .update(approvalChange(body.approved, caller.userId))
    .in("id", ids)
    .eq("account_id", caller.accountId)
    .is("revoked_at", null)
    .select("id")
  if (error) return officeDbError(error, "save the approvals")
  return NextResponse.json({ ok: true, changed: data?.length ?? 0 })
}
