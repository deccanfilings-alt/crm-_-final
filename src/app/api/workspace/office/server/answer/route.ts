// POST /api/workspace/office/server/answer   (the office PC, Bearer device token)
//   { session_id, answer }   its side of the connection, for the laptop
//   { session_id, refuse: true }   it can't take this one
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { cleanSdp } from "@/lib/office/rules"
import { officeDbError, serverDevice, wake } from "@/lib/office/server"

export async function POST(request: Request) {
  const r = await serverDevice(request)
  if (r instanceof NextResponse) return r
  const body = (await request.json().catch(() => ({}))) as { session_id?: unknown; answer?: unknown; refuse?: unknown }
  const id = typeof body.session_id === "string" && /^[0-9a-f-]{36}$/i.test(body.session_id) ? body.session_id : null
  if (!id) return NextResponse.json({ error: "session_id required" }, { status: 400 })
  const now = new Date().toISOString()
  let change: Record<string, unknown>
  if (body.refuse === true) change = { ended_at: now }
  else {
    const answer = cleanSdp(body.answer)
    if (!answer) return NextResponse.json({ error: "answer required" }, { status: 400 })
    change = { answer, answered_at: now }
  }
  const { data, error } = await supabaseAdmin()
    .from("office_sessions")
    .update(change)
    .eq("id", id)
    .eq("server_id", r.server.id)
    .is("ended_at", null)
    .select("id")
    .maybeSingle()
  if (error) return officeDbError(error, "answer the connection")
  if (!data) return NextResponse.json({ error: "That connection has ended" }, { status: 404 })
  wake(`session:${id}`)
  return NextResponse.json({ ok: true })
}
