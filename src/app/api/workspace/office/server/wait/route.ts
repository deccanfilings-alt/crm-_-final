// GET /api/workspace/office/server/wait?active=<id>,<id>
// The office PC (Bearer device token) waits here, up to 25 seconds, for
// laptops asking to connect. Also its "still on" signal, and the check on
// the connections it already has (`active`): which may go on, with which
// folders now, and which must be cut.
// -> { sessions: [{ id, user_name, device_name, folders, offer }],
//      live: { <id>: { user_name, device_name, folders } }, ended: [<id>] }
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { ANSWER_SECONDS } from "@/lib/office/rules"
import { liveSessions, officeDbError, serverDevice, waitFor, type SessionRow } from "@/lib/office/server"

export const dynamic = "force-dynamic"
const WAIT_SECONDS = 25
const COLS = "id, account_id, server_id, user_id, device_id, offer, answer, created_at, expires_at, ended_at"

export async function GET(request: Request) {
  const r = await serverDevice(request)
  if (r instanceof NextResponse) return r
  const { server } = r
  const db = supabaseAdmin()
  const version = (request.headers.get("x-dfw-version") ?? "").slice(0, 20) || null
  await db
    .from("office_servers")
    .update({ last_seen_at: new Date().toISOString(), ...(version ? { app_version: version } : {}) })
    .eq("id", server.id)

  const active = (new URL(request.url).searchParams.get("active") ?? "")
    .split(",")
    .filter((id) => /^[0-9a-f-]{36}$/i.test(id))
    .slice(0, 50)

  try {
    const pending = await waitFor<SessionRow[]>(
      `server:${server.id}`,
      async () => {
        const { data, error } = await db
          .from("office_sessions")
          .select(COLS)
          .eq("server_id", server.id)
          .is("answer", null)
          .is("ended_at", null)
          .gt("created_at", new Date(Date.now() - ANSWER_SECONDS * 1000).toISOString())
          .limit(10)
        if (error) throw new Error(error.message)
        const fresh = ((data ?? []) as SessionRow[]).filter((s) => !active.includes(s.id))
        if (fresh.length) return fresh
        // A connection that must be cut (approval taken back, logged out...): say so now.
        if (active.length) {
          const { data: cur } = await db.from("office_sessions").select(COLS).in("id", active)
          const ok = await liveSessions(server, (cur ?? []) as SessionRow[], db)
          if (active.some((id) => !ok.has(id))) return []
        }
        return null
      },
      { seconds: WAIT_SECONDS, every: active.length ? 3 : 2, signal: request.signal },
    )

    const { data: current } = active.length
      ? await db.from("office_sessions").select(COLS).in("id", active)
      : { data: [] as SessionRow[] }
    const all = [...(pending ?? []), ...((current ?? []) as SessionRow[])]
    const live = await liveSessions(server, all, db)

    // Waiting laptops that may not connect (revoked, not approved...): end them.
    const refused = (pending ?? []).filter((s) => !live.has(s.id)).map((s) => s.id)
    if (refused.length) await db.from("office_sessions").update({ ended_at: new Date().toISOString() }).in("id", refused)

    return NextResponse.json({
      sessions: (pending ?? [])
        .filter((s) => live.has(s.id))
        .map((s) => ({ ...live.get(s.id)!, offer: s.offer })),
      live: Object.fromEntries(active.filter((id) => live.has(id)).map((id) => [id, live.get(id)])),
      ended: active.filter((id) => !live.has(id)),
    })
  } catch (e) {
    return officeDbError({ message: e instanceof Error ? e.message : String(e) }, "check for connections")
  }
}
