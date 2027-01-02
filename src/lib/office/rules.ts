// Office files (migration 113): the rules, kept free of the database so they
// can be tested. See docs/office-files.md.

export const NEEDS_113 = "Office files need the database update (migration 113). Ask the admin to run it."

type PgError = { code?: string; message?: string } | null | undefined

/** Migration 113 not applied yet (missing table or column). */
export function isMissing113(err: PgError): boolean {
  if (!err) return false
  if (err.code && ["42P01", "42703", "PGRST200", "PGRST204", "PGRST205"].includes(err.code)) return true
  return /office_(servers|folders|sessions|file_log)|office_files_approved/.test(err.message ?? "")
}

export type AccountRole = "owner" | "admin" | "agent" | "viewer"

/** Roles an owner can give a folder to (owners always see every folder). */
export const FOLDER_ROLES: { id: Exclude<AccountRole, "owner">; label: string }[] = [
  { id: "admin", label: "Team Leaders" },
  { id: "agent", label: "Staff" },
  { id: "viewer", label: "Viewers" },
]

export function cleanRoles(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const ok = new Set(FOLDER_ROLES.map((r) => r.id as string))
  return Array.from(new Set(input.filter((r): r is string => typeof r === "string" && ok.has(r))))
}

export interface FolderRule {
  roles: string[] | null
  removed_at?: string | null
}

export function canSeeFolder(role: string, folder: FolderRule): boolean {
  if (folder.removed_at) return false
  if (role === "owner") return true
  return (folder.roles ?? []).includes(role)
}

/** Owners and Team Leaders approve laptops; owners' own laptops need no approval. */
export function canApproveLaptops(role: string): boolean {
  return role === "owner" || role === "admin"
}

/** What a paired computer is, for the Office files list (migration 114). */
export const COMPUTER_KINDS = ["office_pc", "laptop"] as const
export type ComputerKind = (typeof COMPUTER_KINDS)[number]
export const KIND_LABEL: Record<ComputerKind, string> = { office_pc: "Office PC", laptop: "Laptop" }

export function cleanKind(input: unknown): ComputerKind | null | undefined {
  if (input === null) return null
  return COMPUTER_KINDS.includes(input as ComputerKind) ? (input as ComputerKind) : undefined
}

/** Migration 114 not applied yet (the office_kind column is missing). */
export function isMissingKind(err: PgError): boolean {
  return Boolean(err && /office_kind/.test(err.message ?? ""))
}

/** Most computers one "Approve selected" can change at once. */
export const MAX_BULK = 100

/** Ask the approvers again only if a week has passed since the last alert for this computer. */
export const REQUEST_ALERT_DAYS = 7

export function laptopApproved(role: string, device: { office_files_approved_at?: string | null }): boolean {
  return role === "owner" || Boolean(device.office_files_approved_at)
}

/** The office PC checks in at least every 25 seconds while it's on. */
export const ONLINE_SECONDS = 90

export function isOnline(lastSeen: string | null | undefined, now = new Date()): boolean {
  if (!lastSeen) return false
  return now.getTime() - Date.parse(lastSeen) <= ONLINE_SECONDS * 1000
}

/** A connection lives this long unless the laptop keeps it going (every few minutes). */
export const SESSION_MINUTES = 15
/** How long the office PC has to answer a new connection. */
export const ANSWER_SECONDS = 60

export function sessionExpiry(now = new Date()): string {
  return new Date(now.getTime() + SESSION_MINUTES * 60_000).toISOString()
}

/** A connection description from WebRTC: text, not too big. */
export function cleanSdp(input: unknown): string | null {
  if (typeof input !== "string") return null
  if (input.length < 20 || input.length > 64_000) return null
  if (!input.startsWith("v=0")) return null
  return input
}

/** Folder name as shown to staff. */
export function cleanFolderName(input: unknown): string | null {
  if (typeof input !== "string") return null
  const s = input.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80)
  return s || null
}

export const LOG_ACTIONS = ["open", "download", "upload"] as const
export type LogAction = (typeof LOG_ACTIONS)[number]

export interface LogEntry {
  folder_id: string
  path: string
  action: LogAction
  bytes: number | null
}

/** Log lines sent by the office PC; anything malformed is dropped. */
export function cleanLogEntries(input: unknown, max = 100): LogEntry[] {
  if (!Array.isArray(input)) return []
  const out: LogEntry[] = []
  for (const e of input.slice(0, max)) {
    if (!e || typeof e !== "object") continue
    const r = e as Record<string, unknown>
    if (typeof r.folder_id !== "string" || !/^[0-9a-f-]{36}$/i.test(r.folder_id)) continue
    if (typeof r.path !== "string" || !r.path.trim()) continue
    if (!LOG_ACTIONS.includes(r.action as LogAction)) continue
    const bytes = typeof r.bytes === "number" && Number.isFinite(r.bytes) && r.bytes >= 0 ? Math.floor(r.bytes) : null
    out.push({ folder_id: r.folder_id, path: r.path.replace(/[\u0000-\u001f]/g, "").slice(0, 1000), action: r.action as LogAction, bytes })
  }
  return out
}

export function formatBytes(n: number | null | undefined): string {
  if (n == null) return ""
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}
