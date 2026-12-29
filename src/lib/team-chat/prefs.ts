// Team Chat pin / mute / archive helpers (migration 110). Pure, so client and
// server share them.

export const MAX_PINS = 3
export const MAX_FORWARD_TARGETS = 5
/** "Always" is stored as this date. */
export const MUTE_FOREVER = "9999-12-31T00:00:00.000Z"

export const NEEDS_110 =
  "Pin, mute and archive need a database update (migration 110). Ask the admin to run it."

export type MuteChoice = "8h" | "1w" | "always"

export const MUTE_CHOICES: { id: MuteChoice; label: string }[] = [
  { id: "8h", label: "8 hours" },
  { id: "1w", label: "1 week" },
  { id: "always", label: "Always" },
]

export interface RoomPref {
  room_id: string
  muted_until: string | null
  archived_at: string | null
}

/** When a mute chosen now ends. */
export function muteUntil(choice: MuteChoice, now = Date.now()): string {
  if (choice === "8h") return new Date(now + 8 * 3_600_000).toISOString()
  if (choice === "1w") return new Date(now + 7 * 86_400_000).toISOString()
  return MUTE_FOREVER
}

export function isMuted(pref: Pick<RoomPref, "muted_until"> | null | undefined, now = Date.now()): boolean {
  if (!pref?.muted_until) return false
  const t = Date.parse(pref.muted_until)
  return Number.isFinite(t) && t > now
}

/** "Muted until 6:30 pm" / "Muted for a week" style label. */
export function muteLabel(pref: Pick<RoomPref, "muted_until"> | null | undefined, now = Date.now()): string | null {
  if (!isMuted(pref, now)) return null
  const t = Date.parse(pref!.muted_until!)
  if (t >= Date.parse("9999-01-01T00:00:00Z")) return "Muted"
  const d = new Date(t)
  const sameDay = new Date(now).toDateString() === d.toDateString()
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })
  return sameDay ? `Muted until ${time}` : `Muted until ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, ${time}`
}

/** Parse the mute value sent to the API: a choice, or null to unmute. */
export function parseMute(v: unknown): MuteChoice | null | undefined {
  if (v === null) return null
  if (v === "8h" || v === "1w" || v === "always") return v
  return undefined
}

/** True when an error means the 110 columns/table aren't there yet. */
export function isMissing110(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return (
    error.code === "42703" || // undefined column
    error.code === "42P01" || // undefined table
    error.code === "PGRST204" || // column not in schema cache
    error.code === "PGRST205" || // table not in schema cache
    /pinned_at|forwarded|team_room_prefs/i.test(error.message || "")
  )
}
