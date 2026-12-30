import { describe, it, expect, vi, beforeEach } from 'vitest'

// Starting a call: direct messages only, busy people, before migration 112.

const ACC = '11111111-2222-3333-4444-555555555555'
const DM = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const CHANNEL = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'

const { st } = vi.hoisted(() => ({
  st: { ready: true, busy: new Set<string>(), inserted: [] as { table: string; row: unknown }[], rang: [] as string[] },
}))

vi.mock('@/lib/team-chat/room-guard', () => ({
  chatCaller: vi.fn(async () => ({ supabase: {}, userId: 'me', accountId: ACC, fullName: 'Jash', role: 'agent' })),
  visibleRoom: vi.fn(async (_c: unknown, id: string) =>
    id === DM
      ? { id, name: 'dm', is_direct: true, is_private: true, dm_user_ids: ['me', 'ravi'] }
      : id === CHANNEL
        ? { id, name: 'gst', is_direct: false, is_private: false, dm_user_ids: null }
        : null,
  ),
}))
vi.mock('@/lib/team-chat/call-server', () => ({
  callsReady: vi.fn(async () => st.ready),
  inACall: vi.fn(async (id: string) => st.busy.has(id)),
  sweepCalls: vi.fn(async () => {}),
  callIceServers: vi.fn(async () => [{ urls: ['stun:stun.l.google.com:19302'] }]),
  notifyIncoming: vi.fn(async (_c: unknown, to: string) => {
    st.rang.push(to)
    return { error: null }
  }),
}))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: vi.fn(() => ({
    from: (table: string) => {
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        update: () => b,
        maybeSingle: async () => ({ data: table === 'profiles' ? { full_name: 'Ravi', avatar_url: null } : null, error: null }),
        insert: (row: unknown) => {
          st.inserted.push({ table, row })
          return {
            select: () => ({ single: async () => ({ data: { id: 'call-1', created_at: '2026-12-30T10:00:00Z', ...(row as object) }, error: null }) }),
            then: (res: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(res),
          }
        },
      }
      return b
    },
  })),
}))

import { POST } from './calls/route'

const start = (body: unknown) => POST(new Request('http://x/api/team-chat/calls', { method: 'POST', body: JSON.stringify(body) }))

beforeEach(() => {
  st.ready = true
  st.busy = new Set()
  st.inserted = []
  st.rang = []
})

describe('start a call', () => {
  it('rings the other person in a direct message', async () => {
    const res = await start({ room_id: DM, kind: 'video' })
    expect(res.status).toBe(200)
    const d = await res.json()
    expect(d.call).toMatchObject({ id: 'call-1', kind: 'video', status: 'ringing' })
    expect(d.peer).toMatchObject({ user_id: 'ravi', name: 'Ravi' })
    expect(d.ice[0].urls[0]).toMatch(/^stun:/)
    expect(st.rang).toEqual(['ravi'])
    const people = st.inserted.find((i) => i.table === 'team_call_participants')!.row as { user_id: string; state: string }[]
    expect(people.map((p) => [p.user_id, p.state])).toEqual([['me', 'joined'], ['ravi', 'invited']])
  })

  it('not in channels yet, and not in chats I cannot see', async () => {
    expect((await start({ room_id: CHANNEL })).status).toBe(400)
    expect((await start({ room_id: 'nope' })).status).toBe(404)
  })

  it('busy: me or them', async () => {
    st.busy.add('ravi')
    const res = await start({ room_id: DM })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/Ravi is on another call/)
    st.busy = new Set(['me'])
    expect((await start({ room_id: DM })).status).toBe(409)
    expect(st.rang).toEqual([])
  })

  it('before migration 112', async () => {
    st.ready = false
    expect((await start({ room_id: DM })).status).toBe(409)
  })
})
