// Office files (migration 113): database helpers for the routes under
// /api/workspace/office (the Workspace app, device token) and
// /api/office-files (the CRM page, signed in). Service role only.

import { NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { deviceFromRequest, type Device } from "@/lib/workspace/tokens"
import { unauthorizedDevice } from "@/lib/workspace/http"
import { NEEDS_113, canSeeFolder, isMissing113, isOnline, laptopApproved } from "./rules"

let ready = false

/** Has migration 113 run? (Cached once it has.) */
export async function officeReady(db: SupabaseClient = supabaseAdmin()): Promise<boolean> {
  if (ready) return true
  const { error } = await db.from("office_servers").select("id").limit(1)
  if (!error) ready = true
  else if (!isMissing113(error)) console.error("[office] ready check:", error.message)
  return ready
}

export function notReady() {
  return NextResponse.json({ error: NEEDS_113, ready: false }, { status: 409 })
}

export function officeDbError(err: { code?: string; message?: string } | null | undefined, label: string) {
  if (isMissing113(err)) return notReady()
  console.error(`[office] ${label}:`, err?.message ?? err)
  return NextResponse.json({ error: `Could not ${label}` }, { status: 500 })
}

export interface OfficeDevice extends Device {
  role: string
  user_name: string
  approved: boolean
}

/** The Workspace app calling (device token), with its person's role, or a response to return. */
export async function officeDevice(request: Request): Promise<OfficeDevice | NextResponse> {
  const db = supabaseAdmin()
  let device: Device | null
  try {
    device = await deviceFromRequest(db, request)
  } catch (e) {
    console.error("[office] device:", e instanceof Error ? e.message : e)
    return NextResponse.json({ error: "Could not check this PC" }, { status: 500 })
  }
  if (!device) return unauthorizedDevice()
  if (!(await officeReady(db))) return notReady()
  const [{ data: profile }, { data: row }] = await Promise.all([
    db.from("profiles").select("full_name, account_role").eq("user_id", device.user_id).maybeSingle(),
    db.from("workspace_devices").select("office_files_approved_at").eq("id", device.id).maybeSingle(),
  ])
  const role = (profile?.account_role as string) || "agent"
  return {
    ...device,
    role,
    user_name: (profile?.full_name as string) || "Teammate",
    approved: laptopApproved(role, { office_files_approved_at: row?.office_files_approved_at as string | null }),
  }
}

export interface ServerRow {
  id: string
  account_id: string
  device_id: string
  name: string
  last_seen_at: string | null
  app_version: string | null
  created_at: string
}

export async function activeServer(accountId: string, db: SupabaseClient = supabaseAdmin()): Promise<ServerRow | null> {
  const { data, error } = await db
    .from("office_servers")
    .select("id, account_id, device_id, name, last_seen_at, app_version, created_at")
    .eq("account_id", accountId)
    .is("disabled_at", null)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return (data as ServerRow) ?? null
}

export interface FolderRow {
  id: string
  name: string
  roles: string[]
  view_only: boolean
  removed_at: string | null
}

export async function serverFolders(serverId: string, db: SupabaseClient = supabaseAdmin()): Promise<FolderRow[]> {
  const { data, error } = await db
    .from("office_folders")
    .select("id, name, roles, view_only, removed_at")
    .eq("server_id", serverId)
    .is("removed_at", null)
    .order("name")
  if (error) throw new Error(error.message)
  return (data ?? []) as FolderRow[]
}

/** What one person may open: folder ids, names and view-only. */
export function foldersFor(role: string, folders: FolderRow[]) {
  return folders.filter((f) => canSeeFolder(role, f)).map((f) => ({ id: f.id, name: f.name, view_only: f.view_only }))
}

export function serverStatus(s: ServerRow | null, now = new Date()) {
  if (!s) return null
  return { id: s.id, name: s.name, online: isOnline(s.last_seen_at, now), last_seen_at: s.last_seen_at, app_version: s.app_version }
}

/** The office server's own device calling, or a response to return. */
export async function serverDevice(request: Request): Promise<{ device: OfficeDevice; server: ServerRow } | NextResponse> {
  const device = await officeDevice(request)
  if (device instanceof NextResponse) return device
  let server: ServerRow | null
  try {
    server = await activeServer(device.account_id)
  } catch (e) {
    return officeDbError({ message: e instanceof Error ? e.message : String(e) }, "load the office server")
  }
  if (!server || server.device_id !== device.id) {
    return NextResponse.json({ error: "This PC isn't the office server any more.", not_server: true }, { status: 403 })
  }
  return { device, server }
}

// ---- waiting ------------------------------------------------------------
// The office PC waits for new connections, and a laptop for the office PC's
// answer, by keeping a request open. A change wakes them at once when it
// happens in this same server process; otherwise they look again every
// couple of seconds.

const waiters = new Map<string, Set<() => void>>()

export function wake(key: string): void {
  const set = waiters.get(key)
  if (!set) return
  waiters.delete(key)
  for (const fn of set) fn()
}

/** Calls `check` until it gives a value, `seconds` pass, or the request goes away. */
export async function waitFor<T>(
  key: string,
  check: () => Promise<T | null>,
  opts: { seconds: number; every: number; signal?: AbortSignal },
): Promise<T | null> {
  const end = Date.now() + opts.seconds * 1000
  for (;;) {
    const found = await check()
    if (found !== null) return found
    const left = end - Date.now()
    if (left <= 0 || opts.signal?.aborted) return null
    await new Promise<void>((resolve) => {
      let set = waiters.get(key)
      if (!set) waiters.set(key, (set = new Set()))
      const done = () => {
        clearTimeout(t)
        set!.delete(done)
        opts.signal?.removeEventListener("abort", done)
        resolve()
      }
      const t = setTimeout(done, Math.min(left, opts.every * 1000))
      set.add(done)
      opts.signal?.addEventListener("abort", done)
    })
  }
}

/** Names for the log and the office PC's list of who's connected. */
export async function deviceNames(ids: string[], db: SupabaseClient = supabaseAdmin()) {
  if (!ids.length) return new Map<string, string>()
  const { data } = await db.from("workspace_devices").select("id, device_name").in("id", ids)
  return new Map((data ?? []).map((d) => [d.id as string, d.device_name as string]))
}

// ---- connections ----------------------------------------------------------

export interface SessionRow {
  id: string
  account_id: string
  server_id: string
  user_id: string
  device_id: string
  offer: string | null
  answer: string | null
  created_at: string
  expires_at: string
  ended_at: string | null
}

export interface LiveSession {
  id: string
  user_name: string
  device_name: string
  folders: { id: string; name: string; view_only: boolean }[]
}

/**
 * Which of these connections may go on, and with which folders now: not
 * ended or run out, the laptop not revoked and still approved, the person
 * still in the account. Folder changes apply on the next look.
 */
export async function liveSessions(
  server: ServerRow,
  sessions: SessionRow[],
  db: SupabaseClient = supabaseAdmin(),
  now = new Date(),
): Promise<Map<string, LiveSession>> {
  const out = new Map<string, LiveSession>()
  const open = sessions.filter((s) => s.server_id === server.id && !s.ended_at && Date.parse(s.expires_at) > now.getTime())
  if (!open.length) return out
  const deviceIds = Array.from(new Set(open.map((s) => s.device_id)))
  const userIds = Array.from(new Set(open.map((s) => s.user_id)))
  const [{ data: devices }, { data: people }, folders] = await Promise.all([
    db.from("workspace_devices").select("id, user_id, account_id, device_name, revoked_at, office_files_approved_at").in("id", deviceIds),
    db.from("profiles").select("user_id, account_id, full_name, account_role").in("user_id", userIds),
    serverFolders(server.id, db),
  ])
  const dev = new Map((devices ?? []).map((d) => [d.id as string, d]))
  const who = new Map((people ?? []).map((p) => [p.user_id as string, p]))
  for (const s of open) {
    const d = dev.get(s.device_id)
    const p = who.get(s.user_id)
    if (!d || d.revoked_at || d.account_id !== server.account_id || d.user_id !== s.user_id) continue
    if (!p || p.account_id !== server.account_id) continue
    const role = (p.account_role as string) || "agent"
    if (!laptopApproved(role, { office_files_approved_at: d.office_files_approved_at as string | null })) continue
    out.set(s.id, {
      id: s.id,
      user_name: (p.full_name as string) || "Teammate",
      device_name: d.device_name as string,
      folders: foldersFor(role, folders),
    })
  }
  return out
}
