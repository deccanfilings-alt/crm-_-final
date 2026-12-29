import { describe, it, expect } from "vitest"
import type { TeamMessage } from "@/types"
import { TEMP_PREFIX, isLocal, settleSent, setLocalStatus, isEchoOfPending, withPending, lastEditable } from "./outbox"

const msg = (id: string, extra: Partial<TeamMessage> = {}): TeamMessage => ({
  id,
  room_id: "r1",
  account_id: "a",
  sender_id: "me",
  content: "hi",
  created_at: "2026-12-29T10:00:00Z",
  updated_at: "2026-12-29T10:00:00Z",
  ...extra,
})

const temp = (extra: Partial<TeamMessage> = {}) => msg(`${TEMP_PREFIX}1`, { local_status: "sending", ...extra })

describe("team chat outbox", () => {
  it("knows local messages", () => {
    expect(isLocal(temp())).toBe(true)
    expect(isLocal(msg("abc"))).toBe(false)
  })

  it("the server copy replaces the sending one in place", () => {
    const list = [msg("a"), temp(), msg("b", { sender_id: "x" })]
    const out = settleSent(list, temp().id, msg("real"))
    expect(out.map((m) => m.id)).toEqual(["a", "real", "b"])
  })

  it("no duplicate when realtime already added it", () => {
    const list = [msg("a"), temp(), msg("real")]
    expect(settleSent(list, temp().id, msg("real")).map((m) => m.id)).toEqual(["a", "real"])
  })

  it("adds it if the temp is gone (chat reloaded meanwhile)", () => {
    expect(settleSent([msg("a")], temp().id, msg("real")).map((m) => m.id)).toEqual(["a", "real"])
  })

  it("marks failed with the reason, and back to sending on retry", () => {
    const failed = setLocalStatus([temp()], temp().id, "failed", "No connection")
    expect(failed[0].local_status).toBe("failed")
    expect(failed[0].local_error).toBe("No connection")
    const again = setLocalStatus(failed, temp().id, "sending")
    expect(again[0].local_status).toBe("sending")
    expect(again[0].local_error).toBeUndefined()
  })

  it("spots the realtime echo of my sending message only", () => {
    const list = [temp({ content: "hello" })]
    expect(isEchoOfPending(list, { sender_id: "me", content: "hello" })).toBe(true)
    expect(isEchoOfPending(list, { sender_id: "me", content: "other" })).toBe(false)
    expect(isEchoOfPending(list, { sender_id: "you", content: "hello" })).toBe(false)
    // a failed one is not being sent: a matching message is a real new one
    expect(isEchoOfPending([temp({ content: "hello", local_status: "failed" })], { sender_id: "me", content: "hello" })).toBe(false)
  })

  it("keeps pending messages when the chat reloads", () => {
    const out = withPending([msg("a"), msg("b")], [temp()])
    expect(out.map((m) => m.id)).toEqual(["a", "b", temp().id])
    expect(withPending([msg("a")], [msg("a")])).toHaveLength(1)
  })

  it("finds my last editable message", () => {
    const list = [
      msg("m1", { content: "first" }),
      msg("o1", { sender_id: "other" }),
      msg("m2", { content: "[Attachment]" }),
      temp(),
    ]
    expect(lastEditable(list, "me")?.id).toBe("m1")
    expect(lastEditable(list, "nobody")).toBeNull()
    expect(lastEditable(list, undefined)).toBeNull()
  })
})
