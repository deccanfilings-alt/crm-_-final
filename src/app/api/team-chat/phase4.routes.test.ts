import { describe, it, expect, vi, beforeEach } from 'vitest'

// Phase 4 route: "remind me". The shared checks (signed in, can see the chat,
// migration 111 run?) are mocked; the admin database is a small fake.

const ACC = '11111111-2222-3333-4444-555555555555'
const ROOM = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const HIDDEN = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const MSG = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
const SECRET_MSG = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'

const { st } = vi.hoisted(() => ({
  st: { ready: true, tables: {} as Record<string, Record<string, unknown>[]> },
}))

vi.mock('@/lib/team-chat/room-guard', () => ({
  chatCaller: vi.fn(async () => ({ supabase: {}, userId: 'me', accountId: ACC, fullName: 'Jash', role: 'agent' })),
  visibleRoom: vi.fn(async (_c: unknown, id: string) =>
    id === HIDDEN ? null : { id, name: 'gst', is_direct: false, is_private: false, dm_user_ids: null },
  ),
  phase4Ready: vi.fn(async () => st.ready),
}))

type Row = Record<string, unknown>
function table(name: string) {
  const filters: ((r: Row) => boolean)[] = []
  let op: 'select' | 'upsert' | 'delete' = 'select'
  let payload: Row = {}
  const rows = () => (st.tables[name] ??= [])
  const matching = () => rows().filter((r) => filters.every((f) => f(r)))
  const run = () => {
    if (op === 'upsert') {
      const i = rows().findIndex((r) => r.user_id === payload.user_id && r.message_id === payload.message_id)
      if (i >= 0) rows()[i] = payload
      else rows().push(payload)
      return { data: null, error: null }
    }
    if (op === 'delete') {
      const keep = rows().filter((r) => !filters.every((f) => f(r)))
      st.tables[name] = keep
      return { data: null, error: null }
    }
    return { data: matching(), error: null }
  }
  const b: Record<string, unknown> = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    order: () => b,
    limit: () => b,
    upsert: (p: Row) => ((op = 'upsert'), (payload = p), b),
    delete: () => ((op = 'delete'), b),
    maybeSingle: async () => ({ data: (run().data as Row[] | null)?.[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
  }
  return b
}
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: vi.fn(() => ({ from: table })) }))

import { GET, PUT, DELETE } from './reminders/route'

const put = (body: unknown) =>
  PUT(new Request('http://x/api/team-chat/reminders', { method: 'PUT', body: JSON.stringify(body) }))
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString()

beforeEach(() => {
  st.ready = true
  st.tables = {
    team_messages: [
      { id: MSG, room_id: ROOM, account_id: ACC },
      { id: SECRET_MSG, room_id: HIDDEN, account_id: ACC },
    ],
    team_message_reminders: [],
  }
})

describe('reminders route', () => {
  it('sets, moves and cancels my reminder', async () => {
    const at = inAnHour()
    const res = await put({ message_id: MSG, remind_at: at })
    expect(res.status).toBe(200)
    expect(st.tables.team_message_reminders).toEqual([
      expect.objectContaining({ user_id: 'me', message_id: MSG, room_id: ROOM, account_id: ACC, sent_at: null }),
    ])
    await put({ message_id: MSG, remind_at: new Date(Date.now() + 7_200_000).toISOString() })
    expect(st.tables.team_message_reminders).toHaveLength(1)

    const list = await (await GET()).json()
    expect(list.ready).toBe(true)
    expect(list.reminders).toHaveLength(1)

    const del = await DELETE(new Request(`http://x/api/team-chat/reminders?message_id=${MSG}`, { method: 'DELETE' }))
    expect(del.status).toBe(200)
    expect(st.tables.team_message_reminders).toHaveLength(0)
  })

  it('refuses a time in the past or too far ahead', async () => {
    expect((await put({ message_id: MSG, remind_at: '2020-01-01T00:00:00Z' })).status).toBe(400)
    expect((await put({ message_id: MSG, remind_at: new Date(Date.now() + 100 * 86_400_000).toISOString() })).status).toBe(400)
  })

  it('refuses messages in chats I cannot see', async () => {
    expect((await put({ message_id: SECRET_MSG, remind_at: inAnHour() })).status).toBe(404)
    expect((await put({ message_id: 'nope', remind_at: inAnHour() })).status).toBe(404)
  })

  it('before migration 111: hidden, and saving says so', async () => {
    st.ready = false
    expect(await (await GET()).json()).toEqual({ ready: false, reminders: [] })
    expect((await put({ message_id: MSG, remind_at: inAnHour() })).status).toBe(409)
  })
})
