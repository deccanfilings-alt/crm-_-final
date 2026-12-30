// Team Chat voice and video calls (migration 112). Pure rules shared by the
// API routes and the call window: what each button does to a call, the line
// posted in the chat afterwards, and when a ringing call counts as missed.
// Sound and video go straight between computers (src/lib/calls/engine.ts);
// only who called whom, when and for how long is stored. Never recorded.

export const NEEDS_112 = "Calls need a database update (migration 112). Ask the admin to run it."

export function isMissing112(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return (
    error.code === "42703" ||
    error.code === "42P01" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    /team_calls|team_call_participants|last_seen_at/i.test(error.message || "")
  )
}

/** How long a call rings before it counts as missed. */
export const RING_SECONDS = 40
/** Everyone's computer sends to everyone else's (no call server), so calls stay small. */
export const MAX_CALL_PEOPLE = 5
/** The call window says "still here" this often. */
export const HEARTBEAT_SECONDS = 30
/** No word from a person for this long: their tab closed or the internet went. */
export const GONE_SECONDS = 90

export type CallKind = "audio" | "video"
export type CallStatus = "ringing" | "active" | "ended"
export type EndReason = "completed" | "missed" | "declined" | "cancelled" | "busy" | "failed"
export type PersonState = "invited" | "joined" | "left" | "declined" | "missed"
export type CallAction = "join" | "decline" | "leave" | "cancel" | "missed" | "ping"

export const CALL_ACTIONS: readonly CallAction[] = ["join", "decline", "leave", "cancel", "missed", "ping"]

export interface CallPerson {
  user_id: string
  state: PersonState
  last_seen_at?: string | null
}

export interface CallFacts {
  status: CallStatus
  started_by: string | null
  created_at: string
  people: CallPerson[]
  /** A call in a channel: no ringing, people come and go, ends when the last one leaves. */
  group?: boolean
}

export interface CallChange {
  /** New state for each person whose state changes. */
  people: Record<string, PersonState>
  /** Set when the call itself changes. */
  status?: CallStatus
  end_reason?: EndReason
  /** First time a second person joined. */
  answered?: boolean
}

export type CallDecision = { ok: true; change: CallChange } | { ok: false; status: number; error: string }

/** Ringing longer than this (plus a little slack for slow phones) means missed. */
export function ringOver(createdAt: string, now = new Date()): boolean {
  return now.getTime() - new Date(createdAt).getTime() > RING_SECONDS * 1000
}

/** Still in the call: joined and heard from recently (or no heartbeat yet). */
export function isPresent(p: CallPerson, now = new Date()): boolean {
  if (p.state !== "joined") return false
  if (!p.last_seen_at) return true
  return now.getTime() - new Date(p.last_seen_at).getTime() <= GONE_SECONDS * 1000
}

/** What a button does to a call. Pure: the route saves the result. */
export function decide(call: CallFacts, action: CallAction, userId: string, now = new Date()): CallDecision {
  const me = call.people.find((p) => p.user_id === userId)
  if (!me) return { ok: false, status: 404, error: "Call not found" }
  if (call.status === "ended") {
    if (action === "leave" || action === "ping" || action === "decline" || action === "missed" || action === "cancel") {
      return { ok: true, change: { people: {} } }
    }
    return { ok: false, status: 409, error: "This call has ended" }
  }

  const people: Record<string, PersonState> = {}
  // A direct call ends when one side hangs up; a channel call when nobody is left.
  const fewest = call.group ? 1 : 2
  const after = (id: string) => people[id] ?? call.people.find((p) => p.user_id === id)!.state
  const joinedAfter = () => call.people.filter((p) => after(p.user_id) === "joined" && (people[p.user_id] || isPresent(p, now)))
  // Everyone still invited misses it when the call ends.
  const endWith = (reason: EndReason): CallDecision => {
    for (const p of call.people) if (after(p.user_id) === "invited") people[p.user_id] = "missed"
    for (const p of call.people) if (after(p.user_id) === "joined") people[p.user_id] = "left"
    return { ok: true, change: { people, status: "ended", end_reason: reason } }
  }

  switch (action) {
    case "ping":
      // Everyone else has gone quiet (tab closed, computer off): end it.
      if (call.status === "active" && joinedAfter().length < fewest) return endWith("completed")
      return { ok: true, change: { people: {} } }
    case "join": {
      if (me.state === "joined") return { ok: true, change: { people: {} } }
      if (call.status === "ringing" && ringOver(call.created_at, now)) return endWith("missed")
      if (joinedAfter().length >= MAX_CALL_PEOPLE) {
        return { ok: false, status: 409, error: `Calls can have up to ${MAX_CALL_PEOPLE} people` }
      }
      people[userId] = "joined"
      return { ok: true, change: { people, status: "active", answered: call.status === "ringing" } }
    }
    case "decline": {
      if (me.state !== "invited") return { ok: true, change: { people: {} } }
      people[userId] = "declined"
      const waiting = call.people.some((p) => p.user_id !== userId && after(p.user_id) === "invited")
      if (call.status === "ringing" && !waiting) return endWith("declined")
      return { ok: true, change: { people } }
    }
    case "cancel":
    case "missed": {
      if (call.status !== "ringing") return { ok: true, change: { people: {} } }
      if (action === "cancel" && call.started_by !== userId) return { ok: false, status: 403, error: "Only the caller can cancel" }
      if (action === "missed" && !ringOver(call.created_at, now)) return { ok: true, change: { people: {} } }
      return endWith(action === "cancel" ? "cancelled" : "missed")
    }
    case "leave": {
      if (call.status === "ringing") {
        if (call.started_by === userId) return endWith("cancelled")
        return decide(call, "decline", userId, now)
      }
      if (me.state !== "joined") return { ok: true, change: { people: {} } }
      people[userId] = "left"
      if (joinedAfter().length < fewest) return endWith("completed")
      return { ok: true, change: { people } }
    }
  }
}

/** "4:05", "1:02:03". */
export function callDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, "0")
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`
}

/** The line posted in the chat when a call ends. */
export function callLine(kind: CallKind, reason: EndReason, seconds: number, people = 0): string {
  const icon = kind === "video" ? "🎥" : "📞"
  const what = kind === "video" ? "video call" : "voice call"
  switch (reason) {
    case "completed":
      return `${icon} ${what[0].toUpperCase()}${what.slice(1)} · ${callDuration(seconds)}${people > 2 ? ` · ${people} people` : ""}`
    case "declined":
      return `${icon} ${what[0].toUpperCase()}${what.slice(1)} declined`
    case "busy":
      return `${icon} Missed ${what} (busy on another call)`
    case "failed":
      return `${icon} ${what[0].toUpperCase()}${what.slice(1)} couldn't connect`
    default:
      return `${icon} Missed ${what}`
  }
}

/** Is this chat line one of ours (so the chat can show it as a call row)? */
export function isCallLine(content: string | null | undefined): boolean {
  return /^(📞|🎥) (Voice call|Video call|Missed voice call|Missed video call)\b/.test(content || "")
}

/**
 * The relay addresses from TURN_URLS, as browsers need them: "turn:" added
 * when it was left out (e.g. "free.expressturn.com:3478"), and a TCP copy of
 * each plain address for networks that block the usual (UDP) route.
 */
export function turnUrls(value: string): string[] {
  const out: string[] = []
  for (const raw of value.split(",").map((u) => u.trim()).filter(Boolean)) {
    const u = /^(turns?|stuns?):/i.test(raw) ? raw : `turn:${raw}`
    if (!out.includes(u)) out.push(u)
    if (/^turn:/i.test(u) && !/[?&]transport=/i.test(u)) {
      const tcp = `${u}?transport=tcp`
      if (!out.includes(tcp)) out.push(tcp)
    }
  }
  return out
}

/** Connection settings for the browser: public STUN, plus a relay (TURN) if one is set up. */
export function iceServers(env: Record<string, string | undefined> = process.env): RTCIceServer[] {
  const out: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }]
  const urls = turnUrls(env.TURN_URLS || "")
  if (urls.length && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
    out.push({ urls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL })
  }
  return out
}
