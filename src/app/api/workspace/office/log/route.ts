// POST /api/workspace/office/log   (the office PC, Bearer device token)
//   { session_id, entries: [{ folder_id, path, action, bytes }] }
// The office PC writes what each laptop opened, downloaded or uploaded:
// it's the one that actually serves the files. Owners read the log.
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { cleanLogEntries } from "@/lib/office/rules"
import { deviceNames, officeDbError, serverDevice, serverFolders } from "@/lib/office/server"

export async function POST(request: Request) {
  const r = await serverDevice(request)
  if (r instanceof NextResponse) return r
  const body = (await request.json().catch(() => ({}))) as { session_id?: unknown; entries?: unknown }
  const id = typeof body.session_id === "string" && /^[0-9a-f-]{36}$/i.test(body.session_id) ? body.session_id : null
  const entries = cleanLogEntries(body.entries)
  if (!id || !entries.length) return NextResponse.json({ error: "session_id and entries required" }, { status: 400 })
  const db = supabaseAdmin()
  try {
    const { data: s } = await db
      .from("office_sessions")
      .select("user_id, device_id, server_id")
      .eq("id", id)
      .maybeSingle()
    if (!s || s.server_id !== r.server.id) return NextResponse.json({ error: "Unknown connection" }, { status: 404 })
    const [{ data: person }, names, folders] = await Promise.all([
      db.from("profiles").select("full_name").eq("user_id", s.user_id).maybeSingle(),
      deviceNames([s.device_id as string], db),
      serverFolders(r.server.id, db),
    ])
    const folderName = new Map(folders.map((f) => [f.id, f.name]))
    const rows = entries
      .filter((e) => folderName.has(e.folder_id))
      .map((e) => ({
        account_id: r.server.account_id,
        user_id: s.user_id,
        device_id: s.device_id,
        folder_id: e.folder_id,
        user_name: (person?.full_name as string) || null,
        device_name: names.get(s.device_id as string) ?? null,
        folder_name: folderName.get(e.folder_id) ?? null,
        path: e.path,
        action: e.action,
        bytes: e.bytes,
      }))
    if (rows.length) {
      const { error } = await db.from("office_file_log").insert(rows)
      if (error) return officeDbError(error, "save the file log")
    }
    return NextResponse.json({ saved: rows.length })
  } catch (e) {
    return officeDbError({ message: e instanceof Error ? e.message : String(e) }, "save the file log")
  }
}
