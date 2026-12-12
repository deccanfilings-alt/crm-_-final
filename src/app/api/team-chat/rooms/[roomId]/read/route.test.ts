import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET, POST } from './route'

const { mockUser, mockUpsert, mockUpdate } = vi.hoisted(() => ({
  mockUser: { id: 'test-user-123' },
  mockUpsert: vi.fn().mockResolvedValue({ data: null, error: null }),
  mockUpdate: vi.fn().mockReturnValue({
    eq: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        contains: vi.fn().mockResolvedValue({ data: null, error: null }),
      }),
    }),
  }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: mockUser }, error: null }),
    },
    rpc: vi.fn().mockResolvedValue({ data: true, error: null }),
  }),
}))

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: vi.fn().mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === 'team_room_reads') {
        return {
          upsert: mockUpsert,
          select: () => ({
            eq: () =>
              Promise.resolve({
                data: [
                  { user_id: 'test-user-123', last_read_at: '2026-12-12T10:00:00Z' },
                  { user_id: 'ravi', last_read_at: '2026-12-12T10:05:00Z' },
                  { user_id: 'left-company', last_read_at: '2026-12-12T10:06:00Z' },
                ],
                error: null,
              }),
          }),
        }
      }
      if (table === 'team_rooms') {
        return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { account_id: 'acc-1' } }) }) }) }
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => Promise.resolve({ data: [{ user_id: 'test-user-123' }, { user_id: 'ravi' }] }),
          }),
        }
      }
      if (table === 'notifications') {
        return { update: mockUpdate }
      }
      return {}
    }),
  }),
}))

vi.mock('@/lib/team-chat/room-access', () => ({
  canViewRoom: vi.fn().mockResolvedValue(true),
}))

describe('POST /api/team-chat/rooms/[roomId]/read', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('marks room read and marks matching notifications as read', async () => {
    const response = await POST(new Request('http://localhost/api/team-chat/rooms/room-123/read', { method: 'POST' }), {
      params: Promise.resolve({ roomId: 'room-123' }),
    })

    expect(response.status).toBe(200)
    expect(typeof (await response.json()).last_read_at).toBe('string')
    expect(mockUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        room_id: 'room-123',
        user_id: 'test-user-123',
      }),
      { onConflict: 'room_id,user_id' }
    )
    expect(mockUpdate).toHaveBeenCalledWith({ read: true })
  })
})

describe('GET /api/team-chat/rooms/[roomId]/read', () => {
  it('returns other current members read times, not mine', async () => {
    const response = await GET(new Request('http://localhost/api/team-chat/rooms/room-123/read'), {
      params: Promise.resolve({ roomId: 'room-123' }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ reads: [{ user_id: 'ravi', last_read_at: '2026-12-12T10:05:00Z' }] })
  })

  it('refuses a room the caller cannot see', async () => {
    const { canViewRoom } = await import('@/lib/team-chat/room-access')
    vi.mocked(canViewRoom).mockResolvedValueOnce(false)
    const response = await GET(new Request('http://localhost/api/team-chat/rooms/room-123/read'), {
      params: Promise.resolve({ roomId: 'room-123' }),
    })
    expect(response.status).toBe(404)
  })
})
