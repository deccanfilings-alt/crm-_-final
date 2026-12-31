// PATCH /api/office-files/folders/:id   (owners)  { roles?: string[], view_only?: boolean }
// Who sees a shared folder, and whether it can only be opened (no saving a copy,
// no uploads). Takes effect on connected laptops within half a minute.
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { chatCaller } from "@/lib/team-chat/room-guard"
import { cleanRoles } from "@/lib/office/rules"
import { officeDbError } from "@/lib/office/server"

type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Ctx) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  if (caller.role !== "owner") return NextResponse.json({ error: "Only owners choose who sees office folders." }, { status: 403 })
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as { roles?: unknown; view_only?: unknown }
  const change: Record<string, unknown> = {}
  if (body.roles !== undefined) change.roles = cleanRoles(body.roles)
  if (typeof body.view_only === "boolean") change.view_only = body.view_only
  if (!Object.keys(change).length) return NextResponse.json({ error: "Nothing to change" }, { status: 400 })
  const { data, error } = await supabaseAdmin()
    .from("office_folders")
    .update(change)
    .eq("id", id)
    .eq("account_id", caller.accountId)
    .is("removed_at", null)
    .select("id, name, roles, view_only")
    .maybeSingle()
  if (error) return officeDbError(error, "save the folder")
  if (!data) return NextResponse.json({ error: "Folder not found" }, { status: 404 })
  return NextResponse.json({ folder: data })
}
