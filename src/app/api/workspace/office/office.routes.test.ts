import { beforeEach, describe, expect, it, vi } from "vitest"

// Office files, end to end through the routes: the office PC registers and
// shares folders, a laptop is approved, connects, gets an answer; folder
// roles decide what it sees; taking the approval back cuts it off.

type Row = Record<string, unknown>
const st = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  // device token -> device
  tokens: {} as Record<string, { id: string; account_id: string; user_id: string; device_name: string }>,
  caller: { userId: "owner-1", accountId: "acc-1", fullName: "Jash", role: "owner" },
}))

function query(table: string) {
  const filters: Array<(r: Row) => boolean> = []
  let op: "select" | "update" | "insert" = "select"
  let payload: Row | Row[] | null = null
  let head = false
  const rows = () => (st.tables[table] ??= [])
  const run = () => {
    if (op === "insert") {
      const list = (Array.isArray(payload) ? payload : [payload!]).map((r) => ({
        id: crypto.randomUUID(),
        created_at: new Date().toISOString(),
        ended_at: null,
        answer: null,
        removed_at: null,
        disabled_at: null,
        roles: table === "office_folders" ? [] : undefined,
        view_only: false,
        ...r,
      }))
      rows().push(...list)
      return { data: list, error: null, count: list.length }
    }
    const hit = rows().filter((r) => filters.every((f) => f(r)))
    if (op === "update") hit.forEach((r) => Object.assign(r, payload))
    return { data: head ? null : hit, error: null, count: hit.length }
  }
  const b: Record<string, unknown> = {
    select: (_c?: string, o?: { head?: boolean }) => ((head = !!o?.head), b),
    insert: (p: Row) => ((op = "insert"), (payload = p), b),
    update: (p: Row) => ((op = "update"), (payload = p), b),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    gt: (c: string, v: string) => (filters.push((r) => String(r[c]) > v), b),
    gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b),
    contains: (c: string, v: Row) => (filters.push((r) => Object.entries(v).every(([k, x]) => (r[c] as Row | undefined)?.[k] === x)), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
    not: (c: string, _op: string, v: string) => (filters.push((r) => !String(r[c]).startsWith(v.replace(/%$/, ""))), b),
    order: () => b,
    limit: () => b,
    maybeSingle: async () => ({ data: (run().data as Row[] | null)?.[0] ?? null, error: null }),
    single: async () => ({ data: (run().data as Row[] | null)?.[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
  }
  return b
}

vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: () => ({ from: (t: string) => query(t) }) }))
vi.mock("@/lib/workspace/tokens", () => ({
  CHROME_DEVICE_PREFIX: "Chrome · ",
  deviceFromRequest: async (_db: unknown, req: Request) => {
    const t = (req.headers.get("authorization") ?? "").replace("Bearer ", "")
    const d = st.tokens[t]
    if (!d) return null
    const row = st.tables.workspace_devices.find((x) => x.id === d.id)
    return row?.revoked_at ? null : d
  },
}))
vi.mock("@/lib/notifications/insert", () => ({
  insertNotifications: async (_db: unknown, rows: Row | Row[]) => {
    const list = (Array.isArray(rows) ? rows : [rows]).map((r) => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...r }))
    ;(st.tables.notifications ??= []).push(...list)
    return { error: null }
  },
}))
vi.mock("@/lib/team-chat/call-server", () => ({ callIceServers: async () => [{ urls: ["stun:x"] }] }))
vi.mock("@/lib/team-chat/room-guard", () => ({ chatCaller: async () => ({ ...st.caller, supabase: {} }) }))

import { GET as status } from "./route"
import { POST as register, PUT as shareFolders } from "./server/route"
import { GET as wait } from "./server/wait/route"
import { POST as answer } from "./server/answer/route"
import { POST as connect } from "./sessions/route"
import { GET as getAnswer, PATCH as keep } from "./sessions/[id]/route"
import { POST as log } from "./log/route"
import { PATCH as setFolder } from "../../office-files/folders/[id]/route"
import { PATCH as setLaptop } from "../../office-files/laptops/[id]/route"
import { PATCH as approveMany } from "../../office-files/laptops/route"
import { GET as overview } from "../../office-files/route"
import { _resetRequestAlerts } from "@/lib/office/request-alert"

const settle = () => new Promise((r) => setTimeout(r, 10))

const SDP = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\n"
const req = (method: string, token: string, body?: unknown, url = "http://x/api") =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  _resetRequestAlerts()
  st.caller = { userId: "owner-1", accountId: "acc-1", fullName: "Jash", role: "owner" }
  st.tables = {
    profiles: [
      { user_id: "owner-1", account_id: "acc-1", full_name: "Jash", account_role: "owner" },
      { user_id: "staff-1", account_id: "acc-1", full_name: "Asha", account_role: "agent" },
      { user_id: "tl-1", account_id: "acc-1", full_name: "Kiran", account_role: "admin" },
      { user_id: "staff-2", account_id: "acc-1", full_name: "Ravi", account_role: "agent" },
      { user_id: "other-owner", account_id: "acc-2", full_name: "Other", account_role: "owner" },
    ],
    notifications: [],
    workspace_devices: [
      { id: "dev-office", account_id: "acc-1", user_id: "owner-1", device_name: "OFFICE-PC", revoked_at: null },
      { id: "dev-laptop", account_id: "acc-1", user_id: "staff-1", device_name: "ASHA-LAPTOP", revoked_at: null },
      { id: "00000000-0000-4000-8000-000000000007", account_id: "acc-1", user_id: "staff-2", device_name: "OFFICE-PC-07", revoked_at: null },
      { id: "00000000-0000-4000-8000-000000000099", account_id: "acc-2", user_id: "other-owner", device_name: "THEIRS", revoked_at: null },
    ],
    office_servers: [],
    office_folders: [],
    office_sessions: [],
    office_file_log: [],
  }
  st.tokens = {
    office: { id: "dev-office", account_id: "acc-1", user_id: "owner-1", device_name: "OFFICE-PC" },
    laptop: { id: "dev-laptop", account_id: "acc-1", user_id: "staff-1", device_name: "ASHA-LAPTOP" },
    pc7: { id: "00000000-0000-4000-8000-000000000007", account_id: "acc-1", user_id: "staff-2", device_name: "OFFICE-PC-07" },
  }
})

async function setUpOffice() {
  expect((await register(req("POST", "office", { name: "Office PC" }))).status).toBe(200)
  const res = await shareFolders(req("PUT", "office", { folders: [{ name: "Clients" }, { name: "Salaries" }] }))
  const { folders } = await res.json()
  return folders as { id: string; name: string }[]
}

describe("office files", () => {
  it("only an owner's PC can become the office server", async () => {
    expect((await register(req("POST", "laptop", { name: "Mine" }))).status).toBe(403)
    await setUpOffice()
    const s = await (await status(req("GET", "office"))).json()
    expect(s.is_server).toBe(true)
    expect(s.folders.map((f: { name: string }) => f.name)).toEqual(["Clients", "Salaries"])
  })

  it("a laptop must be approved, and sees only folders given to its role", async () => {
    const [clients] = await setUpOffice()
    expect((await connect(req("POST", "laptop", { offer: SDP }))).status).toBe(403)

    expect((await setLaptop(req("PATCH", "x", { approved: true }), ctx("dev-laptop"))).status).toBe(200)
    // Approved, but nothing shared with staff yet.
    expect((await connect(req("POST", "laptop", { offer: SDP }))).status).toBe(403)
    expect((await setFolder(req("PATCH", "x", { roles: ["agent"] }), ctx(clients.id))).status).toBe(200)

    const s = await (await status(req("GET", "laptop"))).json()
    expect(s.me).toMatchObject({ approved: true, role: "agent" })
    expect(s.folders).toEqual([{ id: clients.id, name: "Clients", view_only: false }])
    expect(s.server.online).toBe(true)
  })

  it("connects: offer -> the office PC sees it -> answer -> the laptop gets it", async () => {
    const [clients] = await setUpOffice()
    await setLaptop(req("PATCH", "x", { approved: true }), ctx("dev-laptop"))
    await setFolder(req("PATCH", "x", { roles: ["agent"] }), ctx(clients.id))

    const c = await connect(req("POST", "laptop", { offer: SDP }))
    expect(c.status).toBe(200)
    const { id } = await c.json()

    const w = await (await wait(req("GET", "office"))).json()
    expect(w.sessions).toHaveLength(1)
    expect(w.sessions[0]).toMatchObject({ id, user_name: "Asha", device_name: "ASHA-LAPTOP", offer: SDP })
    expect(w.sessions[0].folders.map((f: { name: string }) => f.name)).toEqual(["Clients"])

    expect((await answer(req("POST", "office", { session_id: id, answer: SDP }))).status).toBe(200)
    expect(await (await getAnswer(req("GET", "laptop"), ctx(id))).json()).toEqual({ answer: SDP, ended: false })
    expect((await keep(req("PATCH", "laptop"), ctx(id))).status).toBe(200)

    // Another laptop can't read this connection's answer.
    expect((await getAnswer(req("GET", "office"), ctx(id))).status).toBe(200)
    expect(await (await getAnswer(req("GET", "office"), ctx(id))).json()).toMatchObject({ answer: null, ended: true })

    // The office PC logs what was opened.
    const l = await log(req("POST", "office", { session_id: id, entries: [{ folder_id: clients.id, path: "ABC/GST.pdf", action: "download", bytes: 10 }] }))
    expect(await l.json()).toEqual({ saved: 1 })
    expect(st.tables.office_file_log[0]).toMatchObject({ user_name: "Asha", device_name: "ASHA-LAPTOP", folder_name: "Clients", path: "ABC/GST.pdf" })

    // Approval taken back: the office PC is told to cut it.
    await setLaptop(req("PATCH", "x", { approved: false }), ctx("dev-laptop"))
    const after = await (await wait(req("GET", "office", undefined, `http://x/api?active=${id}`))).json()
    expect(after.ended).toEqual([id])
  })

  it("staff can't change folders or approve laptops", async () => {
    const [clients] = await setUpOffice()
    st.caller = { userId: "staff-1", accountId: "acc-1", fullName: "Asha", role: "agent" }
    expect((await setFolder(req("PATCH", "x", { roles: ["agent"] }), ctx(clients.id))).status).toBe(403)
    expect((await setLaptop(req("PATCH", "x", { approved: true }), ctx("dev-laptop"))).status).toBe(403)
  })

  it("an offline office PC can't be reached", async () => {
    const [clients] = await setUpOffice()
    await setLaptop(req("PATCH", "x", { approved: true }), ctx("dev-laptop"))
    await setFolder(req("PATCH", "x", { roles: ["agent"] }), ctx(clients.id))
    st.tables.office_servers[0].last_seen_at = new Date(Date.now() - 5 * 60_000).toISOString()
    const r = await connect(req("POST", "laptop", { offer: SDP }))
    expect(r.status).toBe(503)
    expect((await r.json()).offline).toBe(true)
  })

  it("a computer waiting for approval alerts owners and Team Leaders once", async () => {
    await setUpOffice()
    await status(req("GET", "pc7"))
    await settle()
    const sent = st.tables.notifications
    expect(sent.map((n) => n.user_id).sort()).toEqual(["owner-1", "tl-1"])
    expect(sent[0]).toMatchObject({ type: "office_files_request", link: "/workspace/office-files" })
    expect(String(sent[0].body)).toContain("Ravi asked for office files on OFFICE-PC-07")

    // Opening it again doesn't alert again (same process, or a week's alert already sent).
    await status(req("GET", "pc7"))
    _resetRequestAlerts()
    await status(req("GET", "pc7"))
    await settle()
    expect(st.tables.notifications).toHaveLength(2)

    // Approved computers and the office server don't alert.
    await status(req("GET", "office"))
    await setLaptop(req("PATCH", "x", { approved: true }), ctx("dev-laptop"))
    await status(req("GET", "laptop"))
    await settle()
    expect(st.tables.notifications).toHaveLength(2)
  })

  it("approve selected: several at once, own account only, approvers only", async () => {
    await setUpOffice()
    const PC7 = "00000000-0000-4000-8000-000000000007"
    const THEIRS = "00000000-0000-4000-8000-000000000099"
    st.caller = { userId: "staff-1", accountId: "acc-1", fullName: "Asha", role: "agent" }
    expect((await approveMany(req("PATCH", "x", { ids: [PC7], approved: true }))).status).toBe(403)

    st.caller = { userId: "tl-1", accountId: "acc-1", fullName: "Kiran", role: "admin" }
    expect((await approveMany(req("PATCH", "x", { ids: [], approved: true }))).status).toBe(400)
    const r = await approveMany(req("PATCH", "x", { ids: [PC7, THEIRS, "not-an-id"], approved: true }))
    expect(await r.json()).toEqual({ ok: true, changed: 1 })
    const rows = st.tables.workspace_devices
    expect(rows.find((d) => d.id === PC7)).toMatchObject({ office_files_approved_by: "tl-1" })
    expect(rows.find((d) => d.id === THEIRS)?.office_files_approved_at ?? null).toBeNull()

    const s = await (await status(req("GET", "pc7"))).json()
    expect(s.me.approved).toBe(true)
  })

  it("marks a computer Office PC or Laptop", async () => {
    await setUpOffice()
    const PC7 = "00000000-0000-4000-8000-000000000007"
    expect((await setLaptop(req("PATCH", "x", { kind: "server" }), ctx(PC7))).status).toBe(400)
    expect((await setLaptop(req("PATCH", "x", { kind: "office_pc" }), ctx(PC7))).status).toBe(200)
    expect((await setLaptop(req("PATCH", "x", {}), ctx(PC7))).status).toBe(400)
    const o = await (await overview()).json()
    expect(o.kinds_ready).toBe(true)
    const row = o.laptops.find((l: { id: string }) => l.id === PC7)
    expect(row).toMatchObject({ kind: "office_pc", approved: false, device_name: "OFFICE-PC-07", user_name: "Ravi" })
    // The office server itself isn't in the list.
    expect(o.laptops.some((l: { id: string }) => l.id === "dev-office")).toBe(false)
  })
})
