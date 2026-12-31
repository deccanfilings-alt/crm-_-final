// A laptop's connection to the office PC (Bearer device token, same laptop).
//   GET     wait (up to 20 s) for the office PC's answer -> { answer | null, ended }
//   PATCH   still using it: keep it going another 15 minutes
//   DELETE  done (closing Office files)
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { sessionExpiry } from "@/lib/office/rules"
import { officeDbError, officeDevice, waitFor } from "@/lib/office/server"

export const dynamic = "force-dynamic"
type Ctx = { params: Promise<{ id: string }> }

async function mine(request: Request, ctx: Ctx) {
  const device = await officeDevice(request)
  if (device instanceof NextResponse) return { res: device }
  const { id } = await ctx.params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { res: NextResponse.json({ error: "Not found" }, { status: 404 }) }
  return { device, id }
}

export async function GET(request: Request, ctx: Ctx) {
  const m = await mine(request, ctx)
  if ("res" in m) return m.res
  const db = supabaseAdmin()
  try {
    const row = await waitFor(
      `session:${m.id}`,
      async () => {
        const { data, error } = await db
          .from("office_sessions")
          .select("answer, ended_at, device_id")
          .eq("id", m.id)
          .maybeSingle()
        if (error) throw new Error(error.message)
        if (!data || data.device_id !== m.device.id) return { answer: null, ended: true }
        if (data.answer || data.ended_at) return { answer: data.answer as string | null, ended: Boolean(data.ended_at) }
        return null
      },
      { seconds: 20, every: 1, signal: request.signal },
    )
    return NextResponse.json(row ?? { answer: null, ended: false })
  } catch (e) {
    return officeDbError({ message: e instanceof Error ? e.message : String(e) }, "connect")
  }
}

export async function PATCH(request: Request, ctx: Ctx) {
  const m = await mine(request, ctx)
  if ("res" in m) return m.res
  if (!m.device.approved) return NextResponse.json({ error: "This laptop isn't approved for office files." }, { status: 403 })
  const { data, error } = await supabaseAdmin()
    .from("office_sessions")
    .update({ expires_at: sessionExpiry() })
    .eq("id", m.id)
    .eq("device_id", m.device.id)
    .is("ended_at", null)
    .select("expires_at")
    .maybeSingle()
  if (error) return officeDbError(error, "keep the connection")
  if (!data) return NextResponse.json({ error: "This connection has ended", ended: true }, { status: 410 })
  return NextResponse.json({ expires_at: data.expires_at })
}

export async function DELETE(request: Request, ctx: Ctx) {
  const m = await mine(request, ctx)
  if ("res" in m) return m.res
  await supabaseAdmin()
    .from("office_sessions")
    .update({ ended_at: new Date().toISOString() })
    .eq("id", m.id)
    .eq("device_id", m.device.id)
    .is("ended_at", null)
  return NextResponse.json({ ok: true })
}
