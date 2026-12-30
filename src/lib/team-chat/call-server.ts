// Server side of Team Chat calls (migration 112): load a call, save what a
// button did (src/lib/team-chat/calls.ts decide), and when a call ends post
// "📞 Voice call · 4:12" / "📞 Missed voice call" in the chat and turn the
// ringing alert into a missed-call alert.

import { supabaseAdmin } from "@/lib/flows/admin-client"
import { insertNotifications } from "@/lib/notifications/insert"
import {
  GONE_SECONDS,
  RING_SECONDS,
  callLine,
  decide,
  iceServers,
  isMissing112,
  isPresent,
  type CallAction,
  type CallChange,
  type CallKind,
  type CallPerson,
  type CallStatus,
  type EndReason,
} from "./calls"

export interface CallRow {
  id: string
  account_id: string
  room_id: string
  started_by: string | null
  kind: CallKind
  status: CallStatus
  end_reason: EndReason | null
  created_at: string
  answered_at: string | null
  ended_at: string | null
}

export interface LoadedCall extends CallRow {
  people: CallPerson[]
  /** In a channel (not a direct message). */
  group: boolean
}

let ready112 = false
/** Has migration 112 run? (Remembered once true.) */
export async function callsReady(): Promise<boolean> {
  if (ready112) return true
  const db = supabaseAdmin()
  const [a, b] = await Promise.all([
    db.from("team_calls").select("id").limit(0),
    db.from("team_call_participants").select("last_seen_at").limit(0),
  ])
  const err = a.error || b.error
  if (err) {
    if (!isMissing112(err)) console.error("[calls] 112 check:", err)
    return false
  }
  ready112 = true
  return true
}

export async function loadCall(callId: string, accountId: string): Promise<LoadedCall | null> {
  if (!/^[0-9a-f-]{36}$/i.test(callId)) return null
  const db = supabaseAdmin()
  const { data: call } = await db
    .from("team_calls")
    .select("*, team_rooms(is_direct)")
    .eq("id", callId)
    .eq("account_id", accountId)
    .maybeSingle()
  if (!call) return null
  const { team_rooms: room, ...row } = call as CallRow & { team_rooms: { is_direct: boolean | null } | null }
  const { data: people } = await db
    .from("team_call_participants")
    .select("user_id, state, last_seen_at")
    .eq("call_id", callId)
  return { ...(row as CallRow), people: (people ?? []) as CallPerson[], group: !room?.is_direct }
}

/** Save a decision; when it ends the call, post the chat line and fix the alerts. */
export async function applyChange(call: LoadedCall, change: CallChange, now = new Date()): Promise<void> {
  const db = supabaseAdmin()
  const at = now.toISOString()
  await Promise.all(
    Object.entries(change.people).map(([userId, state]) =>
      db
        .from("team_call_participants")
        .update({
          state,
          ...(state === "joined" ? { joined_at: at, last_seen_at: at } : {}),
          ...(state === "left" ? { left_at: at } : {}),
        })
        .eq("call_id", call.id)
        .eq("user_id", userId),
    ),
  )
  if (change.status || change.answered) {
    const { error } = await db
      .from("team_calls")
      .update({
        ...(change.status ? { status: change.status } : {}),
        ...(change.end_reason ? { end_reason: change.end_reason, ended_at: at } : {}),
        ...(change.answered && !call.answered_at ? { answered_at: at } : {}),
      })
      .eq("id", call.id)
    if (error) console.error("[calls] update:", error.message)
  }
  if (change.status === "ended" && call.status !== "ended") {
    await afterEnd(call, change, now)
  }
}

/** How many people were in the call at some point. */
function joinedCount(call: LoadedCall, change: CallChange): number {
  return call.people.filter((p) => p.state === "joined" || p.state === "left" || change.people[p.user_id] === "left").length
}

async function afterEnd(call: LoadedCall, change: CallChange, now: Date) {
  const db = supabaseAdmin()
  const reason = change.end_reason ?? "completed"
  const answeredAt = call.answered_at ?? (change.answered ? now.toISOString() : null)
  const seconds = answeredAt ? (now.getTime() - new Date(answeredAt).getTime()) / 1000 : 0
  // A call that was answered is "completed", however it ended.
  const shown: EndReason = answeredAt && reason !== "failed" ? "completed" : reason
  try {
    if (call.started_by) {
      const { error } = await db.from("team_messages").insert({
        room_id: call.room_id,
        account_id: call.account_id,
        sender_id: call.started_by,
        content: callLine(call.kind, shown, seconds, call.group ? joinedCount(call, change) : 0),
        attachments: [],
        mentioned_user_ids: [],
        tagged_contact_ids: [],
      })
      if (error) console.error("[calls] chat line:", error.message)
    }
    // The ringing alert becomes "Missed call" for whoever missed it; read for everyone else.
    const missed = Object.entries(change.people).filter(([, s]) => s === "missed").map(([id]) => id)
    const { data: alerts } = await db
      .from("notifications")
      .select("id, user_id, type, metadata")
      .in("type", ["team_call", "team_call_started"])
      .eq("metadata->>call_id", call.id)
    for (const a of (alerts ?? []) as { id: string; user_id: string; type?: string; metadata: Record<string, unknown> | null }[]) {
      if (call.group) {
        // "Call in #gst" alerts: the call is over.
        await db.from("notifications").update({ read: true }).eq("id", a.id)
        continue
      }
      const from = String(a.metadata?.from_name || "a teammate")
      const what = call.kind === "video" ? "video call" : "voice call"
      const upd = missed.includes(a.user_id)
        ? { title: `${call.kind === "video" ? "🎥" : "📞"} Missed ${what}`, body: `from ${from}`, read: false, created_at: now.toISOString() }
        : { read: true }
      const { error } = await db.from("notifications").update(upd).eq("id", a.id)
      if (error) console.error("[calls] alert:", error.message)
    }
  } catch (e) {
    console.error("[calls] after end:", e instanceof Error ? e.message : e)
  }
}

/** Run one button press for one person. */
export async function runAction(call: LoadedCall, action: CallAction, userId: string, now = new Date()) {
  const d = decide(call, action, userId, now)
  if (!d.ok) return d
  if (action === "ping" || action === "join") {
    // Heartbeat: still here.
    await supabaseAdmin()
      .from("team_call_participants")
      .update({ last_seen_at: now.toISOString() })
      .eq("call_id", call.id)
      .eq("user_id", userId)
  }
  await applyChange(call, d.change, now)
  return d
}

/**
 * Calls nobody closed properly (tab closed, internet gone): ringing too long
 * -> missed; active with fewer than two people still there -> ended. Runs
 * when someone opens the CRM or starts a call, so the chat line still gets posted.
 */
export async function sweepCalls(accountId: string, now = new Date()): Promise<void> {
  const db = supabaseAdmin()
  const { data: open, error } = await db
    .from("team_calls")
    .select("id")
    .eq("account_id", accountId)
    .neq("status", "ended")
    .limit(50)
  if (error || !open?.length) return
  for (const { id } of open as { id: string }[]) {
    const call = await loadCall(id, accountId)
    if (!call) continue
    if (call.status === "ringing") {
      if (now.getTime() - new Date(call.created_at).getTime() > (RING_SECONDS + 20) * 1000) {
        const starter = call.started_by ?? call.people[0]?.user_id
        if (starter) await runAction(call, "missed", starter, now)
      }
      continue
    }
    const here = call.people.filter((p) => isPresent(p, now))
    if (here.length < (call.group ? 1 : 2)) {
      const change: CallChange = { people: {}, status: "ended", end_reason: "completed" }
      for (const p of call.people) {
        if (p.state === "joined") change.people[p.user_id] = "left"
        if (p.state === "invited") change.people[p.user_id] = "missed"
      }
      await applyChange(call, change, now)
    }
  }
}

/** Is this person in a call right now (or being rung)? */
export async function inACall(userId: string, now = new Date()): Promise<boolean> {
  const db = supabaseAdmin()
  const { data } = await db
    .from("team_call_participants")
    .select("call_id, state, last_seen_at, team_calls!inner(status, created_at)")
    .eq("user_id", userId)
    .in("state", ["joined", "invited"])
    .neq("team_calls.status", "ended")
    .limit(10)
  for (const r of (data ?? []) as unknown as { state: string; last_seen_at: string | null; team_calls: { status: string; created_at: string } }[]) {
    if (r.state === "joined" && r.last_seen_at && now.getTime() - new Date(r.last_seen_at).getTime() <= GONE_SECONDS * 1000) return true
    if (r.state === "invited" && r.team_calls.status === "ringing" && now.getTime() - new Date(r.team_calls.created_at).getTime() <= RING_SECONDS * 1000) return true
  }
  return false
}

export async function notifyIncoming(call: CallRow, toUserId: string, fromName: string, roomLabel: string | null) {
  const what = call.kind === "video" ? "video call" : "voice call"
  return insertNotifications(supabaseAdmin(), {
    account_id: call.account_id,
    user_id: toUserId,
    type: "team_call",
    title: `${call.kind === "video" ? "🎥" : "📞"} Incoming ${what}`,
    body: roomLabel ? `${fromName} · ${roomLabel}` : fromName,
    link: `/team-chat?room=${call.room_id}`,
    read: false,
    metadata: { call_id: call.id, room_id: call.room_id, kind: call.kind, from_user: call.started_by, from_name: fromName },
  })
}

// ---- relay (TURN) ------------------------------------------------------

/** Cloudflare's answer, in either of its two shapes; port 53 is dropped (browsers block it). */
export function cloudflareIce(body: unknown): RTCIceServer[] {
  const raw = (body as { iceServers?: unknown })?.iceServers
  const list = (Array.isArray(raw) ? raw : raw ? [raw] : []) as RTCIceServer[]
  return list
    .map((s) => {
      const urls = (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u): u is string => typeof u === "string" && !/:53(\?|$)/.test(u))
      return { ...s, urls }
    })
    .filter((s) => s.urls.length > 0)
}

let relayCache: { at: number; servers: RTCIceServer[] } | null = null
const RELAY_TTL_SECONDS = 6 * 3600

/**
 * Connection settings for a call. With CLOUDFLARE_TURN_KEY_ID and
 * CLOUDFLARE_TURN_API_TOKEN set (Hostinger), asks Cloudflare for short-lived
 * relay passwords (reused for an hour); otherwise STUN plus any fixed TURN_*
 * settings (src/lib/team-chat/calls.ts iceServers). Never throws.
 */
export async function callIceServers(
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
  now = Date.now(),
): Promise<RTCIceServer[]> {
  const base = iceServers(env)
  const keyId = env.CLOUDFLARE_TURN_KEY_ID
  const token = env.CLOUDFLARE_TURN_API_TOKEN
  if (!keyId || !token) return base
  if (relayCache && now - relayCache.at < 3600_000) return [...base, ...relayCache.servers]
  try {
    const res = await fetchFn(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: RELAY_TTL_SECONDS }),
        signal: AbortSignal.timeout(5000),
      },
    )
    if (!res.ok) {
      console.error("[calls] relay: Cloudflare said", res.status)
      return base
    }
    const servers = cloudflareIce(await res.json())
    if (servers.length) relayCache = { at: now, servers }
    return [...base, ...servers]
  } catch (e) {
    console.error("[calls] relay:", e instanceof Error ? e.message : e)
    return base
  }
}

export function resetRelayCacheForTests() {
  relayCache = null
}
