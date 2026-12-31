// POST /api/workspace/office/sessions   (a laptop, Bearer device token)
//   { offer }  ask to connect to the office PC -> { id, expires_at }
// Then wait for the office PC's answer at GET /sessions/:id.
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { cleanSdp, isOnline, sessionExpiry } from "@/lib/office/rules"
import { activeServer, foldersFor, officeDbError, officeDevice, serverFolders, wake } from "@/lib/office/server"

const PER_10_MINUTES = 20

export async function POST(request: Request) {
  const device = await officeDevice(request)
  if (device instanceof NextResponse) return device
  if (!device.approved) {
    return NextResponse.json(
      { error: "This laptop isn't approved for office files yet. Ask an owner or Team Leader to approve it in the CRM (Office files).", not_approved: true },
      { status: 403 },
    )
  }
  const body = (await request.json().catch(() => ({}))) as { offer?: unknown }
  const offer = cleanSdp(body.offer)
  if (!offer) return NextResponse.json({ error: "offer required" }, { status: 400 })
  const db = supabaseAdmin()
  try {
    const server = await activeServer(device.account_id, db)
    if (!server) return NextResponse.json({ error: "No office PC is sharing folders yet." }, { status: 404 })
    if (server.device_id === device.id) return NextResponse.json({ error: "This PC is the office server." }, { status: 400 })
    if (!isOnline(server.last_seen_at)) {
      return NextResponse.json({ error: "The office PC is off or not connected right now.", offline: true }, { status: 503 })
    }
    if (!foldersFor(device.role, await serverFolders(server.id, db)).length) {
      return NextResponse.json({ error: "No office folders are shared with you yet. Ask an owner." }, { status: 403 })
    }
    const { count } = await db
      .from("office_sessions")
      .select("id", { count: "exact", head: true })
      .eq("device_id", device.id)
      .gt("created_at", new Date(Date.now() - 10 * 60_000).toISOString())
    if ((count ?? 0) >= PER_10_MINUTES) {
      return NextResponse.json({ error: "Too many tries. Wait a few minutes." }, { status: 429 })
    }
    const { data, error } = await db
      .from("office_sessions")
      .insert({
        account_id: device.account_id,
        server_id: server.id,
        user_id: device.user_id,
        device_id: device.id,
        offer,
        expires_at: sessionExpiry(),
      })
      .select("id, expires_at")
      .single()
    if (error || !data) return officeDbError(error, "connect")
    wake(`server:${server.id}`)
    return NextResponse.json({ id: data.id, expires_at: data.expires_at })
  } catch (e) {
    return officeDbError({ message: e instanceof Error ? e.message : String(e) }, "connect")
  }
}
