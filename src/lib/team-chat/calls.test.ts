import { describe, expect, it } from "vitest"
import { turnUrls, callDuration, callLine, decide, iceServers, isCallLine, isPresent, ringOver, type CallFacts } from "./calls"

const t0 = new Date("2026-12-30T10:00:00.000Z")
const at = (s: number) => new Date(t0.getTime() + s * 1000)
const ringing = (): CallFacts => ({
  status: "ringing",
  started_by: "asha",
  created_at: t0.toISOString(),
  people: [
    { user_id: "asha", state: "joined", last_seen_at: t0.toISOString() },
    { user_id: "ravi", state: "invited" },
  ],
})
const active = (): CallFacts => ({
  status: "active",
  started_by: "asha",
  created_at: t0.toISOString(),
  people: [
    { user_id: "asha", state: "joined", last_seen_at: at(60).toISOString() },
    { user_id: "ravi", state: "joined", last_seen_at: at(60).toISOString() },
  ],
})

describe("call rules", () => {
  it("answering makes the call active", () => {
    expect(decide(ringing(), "join", "ravi", at(5))).toEqual({
      ok: true,
      change: { people: { ravi: "joined" }, status: "active", answered: true },
    })
  })

  it("answering too late: missed", () => {
    const d = decide(ringing(), "join", "ravi", at(45))
    expect(d).toMatchObject({ ok: true, change: { status: "ended", end_reason: "missed", people: { ravi: "missed", asha: "left" } } })
  })

  it("declining a 1:1 call ends it", () => {
    expect(decide(ringing(), "decline", "ravi", at(3))).toMatchObject({
      ok: true,
      change: { status: "ended", end_reason: "declined", people: { ravi: "declined", asha: "left" } },
    })
  })

  it("the caller hanging up while it rings: cancelled, the other person missed it", () => {
    expect(decide(ringing(), "leave", "asha", at(3))).toMatchObject({
      ok: true,
      change: { status: "ended", end_reason: "cancelled", people: { ravi: "missed" } },
    })
    expect(decide(ringing(), "cancel", "ravi", at(3))).toMatchObject({ ok: false, status: 403 })
  })

  it("missed only after the ring time", () => {
    expect(decide(ringing(), "missed", "asha", at(10))).toEqual({ ok: true, change: { people: {} } })
    expect(decide(ringing(), "missed", "asha", at(41))).toMatchObject({ change: { status: "ended", end_reason: "missed" } })
  })

  it("hanging up a 2-person call ends it as completed", () => {
    expect(decide(active(), "leave", "ravi", at(70))).toMatchObject({
      ok: true,
      change: { status: "ended", end_reason: "completed", people: { ravi: "left", asha: "left" } },
    })
  })

  it("a group call goes on while 2 are left", () => {
    const c = active()
    c.people.push({ user_id: "lead", state: "joined", last_seen_at: at(60).toISOString() })
    expect(decide(c, "leave", "ravi", at(70))).toEqual({ ok: true, change: { people: { ravi: "left" } } })
  })

  it("a channel call goes on with one person and ends when the last one leaves", () => {
    const c: CallFacts = { ...active(), group: true }
    expect(decide(c, "leave", "ravi", at(70))).toEqual({ ok: true, change: { people: { ravi: "left" } } })
    c.people[1].state = "left"
    expect(decide(c, "ping", "asha", at(80))).toEqual({ ok: true, change: { people: {} } })
    expect(decide(c, "leave", "asha", at(90))).toMatchObject({ change: { status: "ended", end_reason: "completed" } })
  })

  it("someone gone quiet doesn't count as still there", () => {
    const c = active()
    c.people.push({ user_id: "lead", state: "joined", last_seen_at: t0.toISOString() })
    expect(decide(c, "leave", "ravi", at(200))).toMatchObject({ change: { status: "ended" } })
    expect(isPresent({ user_id: "x", state: "joined", last_seen_at: t0.toISOString() }, at(91))).toBe(false)
  })

  it("still here: ends the call once the other person has gone quiet", () => {
    expect(decide(active(), "ping", "asha", at(90))).toEqual({ ok: true, change: { people: {} } })
    const c = active()
    c.people[1].last_seen_at = t0.toISOString()
    expect(decide(c, "ping", "asha", at(100))).toMatchObject({ change: { status: "ended", end_reason: "completed" } })
  })

  it("strangers and ended calls", () => {
    expect(decide(ringing(), "join", "zed", at(1))).toMatchObject({ ok: false, status: 404 })
    const ended: CallFacts = { ...active(), status: "ended" }
    expect(decide(ended, "join", "ravi", at(1))).toMatchObject({ ok: false, status: 409 })
    expect(decide(ended, "leave", "ravi", at(1))).toEqual({ ok: true, change: { people: {} } })
  })

  it("no more than 5 people", () => {
    const c: CallFacts = {
      ...active(),
      people: ["a", "b", "c", "d", "e"].map((user_id) => ({ user_id, state: "joined" as const, last_seen_at: at(60).toISOString() })).concat([{ user_id: "f", state: "joined" as const, last_seen_at: at(60).toISOString() }]),
    }
    c.people[5] = { user_id: "f", state: "invited", last_seen_at: null }
    expect(decide(c, "join", "f", at(61))).toMatchObject({ ok: false, status: 409 })
  })

  it("ring time", () => {
    expect(ringOver(t0.toISOString(), at(40))).toBe(false)
    expect(ringOver(t0.toISOString(), at(41))).toBe(true)
  })
})

describe("call lines", () => {
  it("text", () => {
    expect(callDuration(65)).toBe("1:05")
    expect(callDuration(3723)).toBe("1:02:03")
    expect(callLine("audio", "completed", 252)).toBe("📞 Voice call · 4:12")
    expect(callLine("video", "missed", 0)).toBe("🎥 Missed video call")
    expect(callLine("audio", "cancelled", 0)).toBe("📞 Missed voice call")
    expect(callLine("audio", "declined", 0)).toBe("📞 Voice call declined")
    expect(callLine("audio", "completed", 252, 3)).toBe("📞 Voice call · 4:12 · 3 people")
    expect(callLine("audio", "completed", 252, 2)).toBe("📞 Voice call · 4:12")
    expect(isCallLine("📞 Voice call · 4:12")).toBe(true)
    expect(isCallLine("Call me")).toBe(false)
  })

  it("connection settings: STUN, plus TURN only when fully set", () => {
    expect(iceServers({})).toHaveLength(1)
    expect(iceServers({ TURN_URLS: "turn:a:3478", TURN_USERNAME: "u" })).toHaveLength(1)
    expect(iceServers({ TURN_URLS: "turn:a:3478, turns:a:5349", TURN_USERNAME: "u", TURN_CREDENTIAL: "p" })[1]).toEqual({
      urls: ["turn:a:3478", "turn:a:3478?transport=tcp", "turns:a:5349"],
      username: "u",
      credential: "p",
    })
  })

  it("relay addresses: adds turn: when it was left out, and a TCP copy", () => {
    expect(turnUrls("free.expressturn.com:3478")).toEqual(["turn:free.expressturn.com:3478", "turn:free.expressturn.com:3478?transport=tcp"])
    expect(turnUrls("turn:a:3478, turn:a:3478?transport=tcp")).toEqual(["turn:a:3478", "turn:a:3478?transport=tcp"])
    expect(turnUrls("turns:a:443?transport=tcp")).toEqual(["turns:a:443?transport=tcp"])
    expect(turnUrls(" ")).toEqual([])
  })
})
