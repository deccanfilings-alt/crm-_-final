// GET /api/office-files/log?from=YYYY-MM-DD&to=YYYY-MM-DD&user=<id>   (owners)
// Who opened, downloaded or uploaded which office file. Newest first, up to 500.
import { NextResponse } from "next/server"
import { chatCaller } from "@/lib/team-chat/room-guard"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { officeDbError } from "@/lib/office/server"

export const dynamic = "force-dynamic"
const DAY = /^\d{4}-\d{2}-\d{2}$/

export async function GET(request: Request) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  if (caller.role !== "owner") return NextResponse.json({ error: "Owners only" }, { status: 403 })
  const p = new URL(request.url).searchParams
  const from = DAY.test(p.get("from") ?? "") ? p.get("from")! : null
  const to = DAY.test(p.get("to") ?? "") ? p.get("to")! : null
  const user = p.get("user")
  let q = supabaseAdmin()
    .from("office_file_log")
    .select("id, created_at, user_id, user_name, device_name, folder_name, path, action, bytes")
    .eq("account_id", caller.accountId)
    .order("created_at", { ascending: false })
    .limit(500)
  // Days in India time (+05:30).
  if (from) q = q.gte("created_at", `${from}T00:00:00+05:30`)
  if (to) q = q.lte("created_at", `${to}T23:59:59.999+05:30`)
  if (user && /^[0-9a-f-]{36}$/i.test(user)) q = q.eq("user_id", user)
  const { data, error } = await q
  if (error) return officeDbError(error, "load the file log")
  return NextResponse.json({ entries: data ?? [], truncated: (data ?? []).length === 500 })
}
