// GET /api/office-files   (the CRM page, signed in)
// The office PC, its folders, and paired computers (office PCs and laptops):
// owners see and manage everything; Team Leaders also approve computers;
// everyone else sees their own computers and the folders shared with them.
//   DELETE   (owners) turn the office server off from the CRM
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { chatCaller } from "@/lib/team-chat/room-guard"
import { canApproveLaptops, isMissingKind, laptopApproved } from "@/lib/office/rules"
import { activeServer, foldersFor, officeDbError, officeReady, serverFolders, serverStatus, wake } from "@/lib/office/server"
import { CHROME_DEVICE_PREFIX } from "@/lib/workspace/tokens"

export const dynamic = "force-dynamic"

export async function GET() {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  const db = supabaseAdmin()
  if (!(await officeReady(db))) return NextResponse.json({ ready: false })
  try {
    const server = await activeServer(caller.accountId, db)
    const folders = server ? await serverFolders(server.id, db) : []
    const owner = caller.role === "owner"
    const approver = canApproveLaptops(caller.role)

    const BASE = "id, user_id, device_name, last_seen_at, app_version, office_files_approved_at, office_files_approved_by"
    const list = (columns: string) => {
      let q = db
        .from("workspace_devices")
        .select(columns)
        .eq("account_id", caller.accountId)
        .is("revoked_at", null)
        .not("device_name", "like", `${CHROME_DEVICE_PREFIX}%`)
        .order("device_name")
      if (!approver) q = q.eq("user_id", caller.userId)
      return q
    }
    // office_kind arrives with migration 114; until then the type is hidden.
    let kinds = true
    let { data: devices, error } = await list(`${BASE}, office_kind`)
    if (error && isMissingKind(error)) {
      kinds = false
      ;({ data: devices, error } = await list(BASE))
    }
    if (error) return officeDbError(error, "load computers")
    const rows = (devices ?? []) as unknown as Record<string, string | null>[]
    const ids = Array.from(new Set(rows.flatMap((d) => [d.user_id, d.office_files_approved_by].filter(Boolean) as string[])))
    const { data: people } = ids.length
      ? await db.from("profiles").select("user_id, full_name, account_role").in("user_id", ids)
      : { data: [] }
    const who = new Map((people ?? []).map((p) => [p.user_id as string, p]))

    return NextResponse.json({
      ready: true,
      me: { role: caller.role, can_manage: owner, can_approve: approver },
      kinds_ready: kinds,
      server: serverStatus(server),
      folders: owner
        ? folders.map((f) => ({ id: f.id, name: f.name, roles: f.roles, view_only: f.view_only }))
        : foldersFor(caller.role, folders),
      laptops: rows
        .filter((d) => d.id !== server?.device_id)
        .map((d) => {
          const role = (who.get(d.user_id as string)?.account_role as string) || "agent"
          return {
            id: d.id,
            device_name: d.device_name,
            user_id: d.user_id,
            user_name: (who.get(d.user_id as string)?.full_name as string) || "Teammate",
            last_seen_at: d.last_seen_at,
            approved: laptopApproved(role, d as { office_files_approved_at: string | null }),
            owner_laptop: role === "owner",
            approved_at: d.office_files_approved_at,
            kind: kinds ? d.office_kind ?? null : null,
            approved_by: d.office_files_approved_by ? (who.get(d.office_files_approved_by as string)?.full_name as string) || null : null,
          }
        }),
    })
  } catch (e) {
    return officeDbError({ message: e instanceof Error ? e.message : String(e) }, "load office files")
  }
}

export async function DELETE() {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  if (caller.role !== "owner") return NextResponse.json({ error: "Owners only" }, { status: 403 })
  const db = supabaseAdmin()
  try {
    const server = await activeServer(caller.accountId, db)
    if (!server) return NextResponse.json({ ok: true })
    const now = new Date().toISOString()
    await db.from("office_servers").update({ disabled_at: now }).eq("id", server.id)
    await db.from("office_sessions").update({ ended_at: now }).eq("server_id", server.id).is("ended_at", null)
    wake(`server:${server.id}`)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return officeDbError({ message: e instanceof Error ? e.message : String(e) }, "turn off the office server")
  }
}
