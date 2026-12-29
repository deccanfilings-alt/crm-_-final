import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'

const ME = 'u-me'
const ROOM = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const DM = 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee'

const { state, calls } = vi.hoisted(() => ({
  state: {
    user: { id: 'u-me' } as { id: string } | null,
    messages: [] as Record<string, unknown>[],
    rooms: [] as Record<string, unknown>[],
  },
  calls: { ilike: [] as string[], roomEq: [] as string[] },
}))

// A tiny query builder: records filters, resolves to the table's rows.
function builder(rows: () => unknown[], single?: unknown) {
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'neq', 'in', 'order', 'limit']) {
    b[m] = vi.fn((col: string, val: string) => {
      if (m === 'eq' && col === 'room_id') calls.roomEq.push(val)
      return b
    })
  }
  b.ilike = vi.fn((_c: string, v: string) => {
    calls.ilike.push(v)
    return b
  })
  b.maybeSingle = vi.fn(async () => ({ data: single }))
  b.then = (res: (v: unknown) => void) => res({ data: rows(), error: null })
  return b
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: state.user } })) },
    from: vi.fn((table: string) =>
      table === 'profiles'
        ? builder(() => [], { account_id: 'acc-1' })
        : table === 'team_messages'
          ? builder(() => state.messages)
          : builder(() => state.rooms),
    ),
  })),
}))

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: vi.fn(() => ({
    from: vi.fn(() =>
      builder(() => [
        { user_id: 'u-me', full_name: 'Jash' },
        { user_id: 'u-asha', full_name: 'Asha' },
      ]),
    ),
  })),
}))

const call = (q: string) => GET(new Request(`https://crm.test/api/team-chat/search?${q}`))

describe('GET /api/team-chat/search', () => {
  beforeEach(() => {
    state.user = { id: ME }
    calls.ilike = []
    calls.roomEq = []
    state.messages = [
      { id: 'm2', room_id: DM, sender_id: 'u-asha', content: 'GST login sent', created_at: '2026-12-29T10:00:00Z' },
      { id: 'm1', room_id: ROOM, sender_id: ME, content: 'gst due 11th', created_at: '2026-12-28T10:00:00Z' },
    ]
    state.rooms = [
      { id: ROOM, name: 'general', is_direct: false, dm_user_ids: null },
      { id: DM, name: 'dm', is_direct: true, dm_user_ids: [ME, 'u-asha'] },
    ]
  })

  it('finds messages with chat and sender names', async () => {
    const res = await call('q=gst')
    const body = await res.json()
    expect(calls.ilike).toEqual(['%gst%'])
    expect(body.results.map((r: { id: string; room_label: string; sender_name: string }) => [r.id, r.room_label, r.sender_name])).toEqual([
      ['m2', 'Asha', 'Asha'],
      ['m1', '#general', 'You'],
    ])
  })

  it('too-short query returns nothing without searching', async () => {
    const body = await (await call('q=g')).json()
    expect(body.results).toEqual([])
    expect(calls.ilike).toEqual([])
  })

  it('one chat only, and rejects a bad room id', async () => {
    await call(`q=gst&room=${ROOM}`)
    expect(calls.roomEq).toEqual([ROOM])
    expect((await call('q=gst&room=x')).status).toBe(400)
  })

  it('drops messages whose chat the caller cannot see', async () => {
    state.rooms = state.rooms.filter((r) => r.id === ROOM)
    const body = await (await call('q=gst')).json()
    expect(body.results.map((r: { id: string }) => r.id)).toEqual(['m1'])
  })

  it('401 when signed out', async () => {
    state.user = null
    expect((await call('q=gst')).status).toBe(401)
  })
})
