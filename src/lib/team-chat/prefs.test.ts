import { describe, it, expect } from "vitest"
import { MUTE_FOREVER, isMissing110, isMuted, muteLabel, muteUntil, parseMute } from "./prefs"

const NOW = Date.parse("2026-12-29T10:00:00Z")

describe("team chat mute helpers", () => {
  it("works out when a mute ends", () => {
    expect(muteUntil("8h", NOW)).toBe("2026-12-29T18:00:00.000Z")
    expect(muteUntil("1w", NOW)).toBe("2027-01-05T10:00:00.000Z")
    expect(muteUntil("always", NOW)).toBe(MUTE_FOREVER)
  })

  it("is muted only until then", () => {
    expect(isMuted({ muted_until: "2026-12-29T18:00:00Z" }, NOW)).toBe(true)
    expect(isMuted({ muted_until: "2026-12-29T09:00:00Z" }, NOW)).toBe(false)
    expect(isMuted({ muted_until: null }, NOW)).toBe(false)
    expect(isMuted(null, NOW)).toBe(false)
    expect(isMuted({ muted_until: "nonsense" }, NOW)).toBe(false)
  })

  it("labels mutes", () => {
    expect(muteLabel({ muted_until: MUTE_FOREVER }, NOW)).toBe("Muted")
    expect(muteLabel({ muted_until: "2026-12-29T09:00:00Z" }, NOW)).toBeNull()
    expect(muteLabel({ muted_until: "2027-01-05T10:00:00Z" }, NOW)).toMatch(/^Muted until 5 Jan/)
  })

  it("reads the API's mute value", () => {
    expect(parseMute(null)).toBeNull()
    expect(parseMute("8h")).toBe("8h")
    expect(parseMute("forever")).toBeUndefined()
    expect(parseMute(3)).toBeUndefined()
  })

  it("spots 'migration 110 not run yet' errors", () => {
    expect(isMissing110({ code: "42703", message: "column team_messages.pinned_at does not exist" })).toBe(true)
    expect(isMissing110({ code: "PGRST205", message: "Could not find the table 'public.team_room_prefs'" })).toBe(true)
    expect(isMissing110({ code: "23505", message: "duplicate key" })).toBe(false)
    expect(isMissing110(null)).toBe(false)
  })
})
