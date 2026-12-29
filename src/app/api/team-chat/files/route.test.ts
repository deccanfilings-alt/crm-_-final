import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET } from './route'

const ACC = '11111111-2222-3333-4444-555555555555'
const ROOM = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const PATH = `account-${ACC}/room-${ROOM}/1-GST_list.pdf`

const { state, sign } = vi.hoisted(() => ({
  state: { user: { id: 'u1' } as { id: string } | null, accountId: '11111111-2222-3333-4444-555555555555', canView: true },
  sign: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: state.user } })) },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: { account_id: state.accountId } })) })),
      })),
    })),
  })),
}))

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: vi.fn(() => ({
    storage: { from: vi.fn(() => ({ createSignedUrl: sign })) },
  })),
}))

vi.mock('@/lib/team-chat/room-access', () => ({
  canViewRoom: vi.fn(async () => state.canView),
}))

const call = (q: string) => GET(new Request(`https://crm.test/api/team-chat/files?${q}`))

describe('GET /api/team-chat/files', () => {
  beforeEach(() => {
    state.user = { id: 'u1' }
    state.accountId = ACC
    state.canView = true
    sign.mockReset()
    sign.mockResolvedValue({ data: { signedUrl: 'https://storage.test/signed' }, error: null })
  })

  it('opens a file for someone in the chat', async () => {
    const res = await call(`path=${encodeURIComponent(PATH)}`)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('https://storage.test/signed')
    expect(sign).toHaveBeenCalledWith(PATH, 600, undefined)
  })

  it('?download signs a save-as link with a safe name', async () => {
    await call(`path=${encodeURIComponent(PATH)}&download=${encodeURIComponent('GST list')}`)
    expect(sign).toHaveBeenCalledWith(PATH, 600, { download: 'GST list' })
    await call(`path=${encodeURIComponent(PATH)}&download=`)
    expect(sign).toHaveBeenLastCalledWith(PATH, 600, { download: '1-GST_list.pdf' })
  })

  it('404 for bad paths, other accounts and chats you are not in', async () => {
    expect((await call('path=../../etc')).status).toBe(404)
    state.accountId = '99999999-2222-3333-4444-555555555555'
    expect((await call(`path=${encodeURIComponent(PATH)}`)).status).toBe(404)
    state.accountId = ACC
    state.canView = false
    expect((await call(`path=${encodeURIComponent(PATH)}`)).status).toBe(404)
    expect(sign).not.toHaveBeenCalled()
  })

  it('401 when signed out', async () => {
    state.user = null
    expect((await call(`path=${encodeURIComponent(PATH)}`)).status).toBe(401)
  })
})
