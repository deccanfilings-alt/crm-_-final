import { describe, it, expect, vi, beforeEach } from 'vitest'

// Phase 3 routes: settings (mute/archive), pins, forward. The shared checks
// (signed in, can see the chat, migration 110 run?) are mocked; the admin
// database is a small in-memory fake.

const ACC = '11111111-2222-3333-4444-555555555555'
const SRC = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const DST = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const HIDDEN = 'cccccccc-cccc-cccc-cccc-cccccccccccc'

const { st } = vi.hoisted(() => ({
  st: {
    ready: true,
    tables: {} as Record<string, Record<string, unknown>[]>,
    copies: [] as [string, string][],
  },
}))

vi.mock('@/lib/team-chat/room-guard', () => ({
  chatCaller: vi.fn(async () => ({ supabase: {}, userId: 'me', accountId: ACC, fullName: 'Jash', role: 'admin' })),
  visibleRoom: vi.fn(async (_c: unknown, id: string) =>
    id === HIDDEN ? null : { id, name: id === SRC ? 'general' : 'gst', is_direct: false, is_private: false, dm_user_ids: null },
  ),
  phase3Ready: vi.fn(async () => st.ready),
}))
vi.mock('@/lib/team-chat/notify', () => ({ notifyRoomMessage: vi.fn(async () => 0) }))

type Row = Record<string, unknown>
function table(name: string) {
  const filters: ((r: Row) => boolean)[] = []
  let op: 'select' | 'update' | 'insert' | 'upsert' = 'select'
  let payload: Row = {}
  let order: string | null = null
  let lim = Infinity
  const rows = () => (st.tables[name] ??= [])
  const matching = () => {
    let out = rows().filter((r) => filters.every((f) => f(r)))
    if (order) out = [...out].sort((a, b) => String(b[order!]).localeCompare(String(a[order!])))
    return out.slice(0, lim)
  }
  const run = () => {
    if (op === 'insert') {
      const row = { id: `new-${rows().length + 1}`, ...payload }
      rows().push(row)
      return { data: row, error: null }
    }
    if (op === 'upsert') {
      const i = rows().findIndex((r) => r.user_id === payload.user_id && r.room_id === payload.room_id)
      if (i >= 0) rows()[i] = payload
      else rows().push(payload)
      return { data: null, error: null }
    }
    if (op === 'update') {
      matching().forEach((r) => Object.assign(r, payload))
      return { data: null, error: null }
    }
    return { data: matching(), error: null }
  }
  const b: Record<string, unknown> = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
    not: (c: string) => (filters.push((r) => r[c] != null), b),
    order: (c: string) => ((order = c), b),
    limit: (n: number) => ((lim = n), b),
    update: (p: Row) => ((op = 'update'), (payload = p), b),
    insert: (p: Row) => ((op = 'insert'), (payload = p), b),
    upsert: (p: Row) => ((op = 'upsert'), (payload = p), b),
    maybeSingle: async () => ({ data: run().data instanceof Array ? (run().data as Row[])[0] ?? null : run().data, error: null }),
    single: async () => run(),
    then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
  }
  return b
}
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: vi.fn(() => ({
    from: table,
    storage: {
      from: () => ({
        copy: async (from: string, to: string) => {
          st.copies.push([from, to])
          return { error: null }
        },
      }),
    },
  })),
}))

import { PUT as putPref } from './prefs/route'
import { POST as postPin } from './rooms/[roomId]/pins/route'
import { POST as forward } from './forward/route'

const json = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const roomParams = (roomId: string) => ({ params: Promise.resolve({ roomId }) })

beforeEach(() => {
  st.ready = true
  st.copies = []
  st.tables = {
    team_room_prefs: [],
    profiles: [{ user_id: 'me', full_name: 'Jash' }],
    team_messages: [
      { id: 'p1', room_id: SRC, sender_id: 'me', content: 'one', pinned_at: '2026-12-01T00:00:00Z' },
      { id: 'p2', room_id: SRC, sender_id: 'me', content: 'two', pinned_at: '2026-12-02T00:00:00Z' },
      { id: 'p3', room_id: SRC, sender_id: 'me', content: 'three', pinned_at: '2026-12-03T00:00:00Z' },
      {
        id: 'm4',
        room_id: SRC,
        account_id: ACC,
        sender_id: 'me',
        content: 'GST list attached',
        pinned_at: null,
        tagged_contact_ids: [],
        attachments: [
          {
            path: `account-${ACC}/room-${SRC}/1767000000000-GST_list.pdf`,
            name: 'GST list.pdf',
          },
        ],
      },
    ],
  }
})

describe('PUT /api/team-chat/prefs', () => {
  it('mutes and archives my own chat', async () => {
    const res = await putPref(new Request('https://x/api/team-chat/prefs', { ...json({ room_id: SRC, mute: 'always' }), method: 'PUT' }))
    expect(res.status).toBe(200)
    expect((await res.json()).pref.muted_until).toBe('9999-12-31T00:00:00.000Z')
    await putPref(new Request('https://x', { ...json({ room_id: SRC, archived: true }), method: 'PUT' }))
    const row = st.tables.team_room_prefs[0]
    expect(row).toMatchObject({ user_id: 'me', room_id: SRC, muted_until: '9999-12-31T00:00:00.000Z' })
    expect(row.archived_at).toBeTruthy()
  })

  it('rejects bad values, unseen chats, and says when 110 is missing', async () => {
    expect((await putPref(new Request('https://x', { ...json({ room_id: SRC, mute: 'forever' }), method: 'PUT' }))).status).toBe(400)
    expect((await putPref(new Request('https://x', { ...json({ room_id: HIDDEN, archived: true }), method: 'PUT' }))).status).toBe(404)
    st.ready = false
    expect((await putPref(new Request('https://x', { ...json({ room_id: SRC, archived: true }), method: 'PUT' }))).status).toBe(409)
  })
})

describe('POST /api/team-chat/rooms/<id>/pins', () => {
  it('a 4th pin replaces the oldest', async () => {
    const res = await postPin(new Request('https://x', json({ message_id: 'm4', pinned: true })), roomParams(SRC))
    expect(res.status).toBe(200)
    const pinned = st.tables.team_messages.filter((m) => m.pinned_at).map((m) => m.id).sort()
    expect(pinned).toEqual(['m4', 'p2', 'p3'])
    expect(st.tables.team_messages.find((m) => m.id === 'm4')?.pinned_by).toBe('me')
  })

  it('unpins', async () => {
    await postPin(new Request('https://x', json({ message_id: 'p2', pinned: false })), roomParams(SRC))
    expect(st.tables.team_messages.find((m) => m.id === 'p2')?.pinned_at).toBeNull()
  })

  it('409 before migration 110', async () => {
    st.ready = false
    expect((await postPin(new Request('https://x', json({ message_id: 'm4', pinned: true })), roomParams(SRC))).status).toBe(409)
  })
})

describe('POST /api/team-chat/forward', () => {
  it('copies the message and its files into the other chat', async () => {
    const res = await forward(new Request('https://x', json({ message_id: 'm4', room_ids: [DST] })))
    expect(res.status).toBe(200)
    expect(st.copies).toHaveLength(1)
    expect(st.copies[0][0]).toBe(`account-${ACC}/room-${SRC}/1767000000000-GST_list.pdf`)
    expect(st.copies[0][1]).toMatch(new RegExp(`^account-${ACC}/room-${DST}/\\d+-GST_list\\.pdf$`))
    const copy = st.tables.team_messages.find((m) => m.room_id === DST)!
    expect(copy).toMatchObject({ content: 'GST list attached', forwarded: true, mentioned_user_ids: [], sender_id: 'me' })
    expect((copy.attachments as { path: string }[])[0].path).toBe(st.copies[0][1])
  })

  it('no label before 110, but still forwards', async () => {
    st.ready = false
    await forward(new Request('https://x', json({ message_id: 'm4', room_ids: [DST] })))
    expect(st.tables.team_messages.find((m) => m.room_id === DST)).not.toHaveProperty('forwarded')
  })

  it('refuses more than 5 chats and chats you cannot see', async () => {
    const six = Array.from({ length: 6 }, (_, i) => `dddddddd-dddd-dddd-dddd-00000000000${i}`)
    expect((await forward(new Request('https://x', json({ message_id: 'm4', room_ids: six })))).status).toBe(400)
    expect((await forward(new Request('https://x', json({ message_id: 'm4', room_ids: [HIDDEN] })))).status).toBe(404)
    expect(st.tables.team_messages.some((m) => m.room_id === HIDDEN)).toBe(false)
  })
})
