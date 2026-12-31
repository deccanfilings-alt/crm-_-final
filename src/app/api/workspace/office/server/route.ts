// The office server: the office PC's Workspace app (Bearer device token).
//   POST   { name }                  make this PC the office server (owners only;
//                                    replaces any other office server)
//   PUT    { folders: [{ id?, name }] }  the folders it shares, in full: new
//                                    ones are added, missing ones removed.
//                                    -> { folders: [{ id, name }] } same order
//   DELETE                           this PC stops sharing
// Folder paths stay on the office PC; only names come here.
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { cleanFolderName } from "@/lib/office/rules"
import { activeServer, officeDbError, officeDevice, serverDevice, serverFolders, wake } from "@/lib/office/server"

export async function POST(request: Request) {
  const device = await officeDevice(request)
  if (device instanceof NextResponse) return device
  if (device.role !== "owner") {
    return NextResponse.json({ error: "Only an owner can make a PC the office server." }, { status: 403 })
  }
  const body = (await request.json().catch(() => ({}))) as { name?: unknown }
  const name = cleanFolderName(body.name) || device.device_name
  const db = supabaseAdmin()
  try {
    const current = await activeServer(device.account_id, db)
    if (current?.device_id === device.id) {
      await db.from("office_servers").update({ name }).eq("id", current.id)
      return NextResponse.json({ server_id: current.id })
    }
    if (current) {
      await db.from("office_servers").update({ disabled_at: new Date().toISOString() }).eq("id", current.id)
      wake(`server:${current.id}`)
    }
    const { data, error } = await db
      .from("office_servers")
      .insert({ account_id: device.account_id, device_id: device.id, name, created_by: device.user_id, last_seen_at: new Date().toISOString() })
      .select("id")
      .single()
    if (error || !data) return officeDbError(error, "make this PC the office server")
    return NextResponse.json({ server_id: data.id })
  } catch (e) {
    return officeDbError({ message: e instanceof Error ? e.message : String(e) }, "make this PC the office server")
  }
}

export async function PUT(request: Request) {
  const r = await serverDevice(request)
  if (r instanceof NextResponse) return r
  const body = (await request.json().catch(() => ({}))) as { folders?: unknown }
  if (!Array.isArray(body.folders) || body.folders.length > 50) {
    return NextResponse.json({ error: "Up to 50 shared folders" }, { status: 400 })
  }
  const wanted = body.folders.map((f) => {
    const o = (f ?? {}) as { id?: unknown; name?: unknown }
    return { id: typeof o.id === "string" ? o.id : null, name: cleanFolderName(o.name) }
  })
  if (wanted.some((f) => !f.name)) return NextResponse.json({ error: "Every folder needs a name" }, { status: 400 })
  const db = supabaseAdmin()
  try {
    const existing = await serverFolders(r.server.id, db)
    const byId = new Map(existing.map((f) => [f.id, f]))
    const out: { id: string; name: string }[] = []
    for (const f of wanted) {
      const old = f.id ? byId.get(f.id) : undefined
      if (old) {
        if (old.name !== f.name) await db.from("office_folders").update({ name: f.name }).eq("id", old.id)
        out.push({ id: old.id, name: f.name! })
        byId.delete(old.id)
        continue
      }
      const { data, error } = await db
        .from("office_folders")
        .insert({ account_id: r.server.account_id, server_id: r.server.id, name: f.name })
        .select("id")
        .single()
      if (error || !data) return officeDbError(error, "add the folder")
      out.push({ id: data.id as string, name: f.name! })
    }
    const gone = Array.from(byId.keys())
    if (gone.length) await db.from("office_folders").update({ removed_at: new Date().toISOString() }).in("id", gone)
    return NextResponse.json({ folders: out })
  } catch (e) {
    return officeDbError({ message: e instanceof Error ? e.message : String(e) }, "save the shared folders")
  }
}

export async function DELETE(request: Request) {
  const r = await serverDevice(request)
  if (r instanceof NextResponse) return r
  const { error } = await supabaseAdmin().from("office_servers").update({ disabled_at: new Date().toISOString() }).eq("id", r.server.id)
  if (error) return officeDbError(error, "stop sharing")
  return NextResponse.json({ ok: true })
}
