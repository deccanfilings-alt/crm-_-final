// PATCH /api/office-files/laptops/:id   (owners and Team Leaders)
//   { approved?: boolean, kind?: "office_pc" | "laptop" | null }
// Approve a paired computer (office PC or laptop) for office files, or take
// the approval back (connected computers are cut within half a minute), and
// label it Office PC or Laptop (migration 114).
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { chatCaller } from "@/lib/team-chat/room-guard"
import { canApproveLaptops, cleanKind, isMissingKind } from "@/lib/office/rules"
import { officeDbError } from "@/lib/office/server"
import { approvalChange } from "../shared"

type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Ctx) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  if (!canApproveLaptops(caller.role)) {
    return NextResponse.json({ error: "Only owners and Team Leaders approve computers." }, { status: 403 })
  }
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as { approved?: unknown; kind?: unknown }
  const change: Record<string, string | null> = {}
  if (body.approved !== undefined) {
    if (typeof body.approved !== "boolean") return NextResponse.json({ error: "approved must be true or false" }, { status: 400 })
    Object.assign(change, approvalChange(body.approved, caller.userId))
  }
  if (body.kind !== undefined) {
    const kind = cleanKind(body.kind)
    if (kind === undefined) return NextResponse.json({ error: "kind must be office_pc, laptop or null" }, { status: 400 })
    change.office_kind = kind
  }
  if (!Object.keys(change).length) return NextResponse.json({ error: "approved or kind required" }, { status: 400 })
  const { data, error } = await supabaseAdmin()
    .from("workspace_devices")
    .update(change)
    .eq("id", id)
    .eq("account_id", caller.accountId)
    .is("revoked_at", null)
    .select("id")
    .maybeSingle()
  if (error && isMissingKind(error)) {
    return NextResponse.json({ error: "Marking Office PC or Laptop needs the database update (migration 114)." }, { status: 409 })
  }
  if (error) return officeDbError(error, "save the change")
  if (!data) return NextResponse.json({ error: "Computer not found" }, { status: 404 })
  return NextResponse.json({ ok: true })
}
