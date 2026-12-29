import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { chatCaller, phase3Ready, visibleRoom } from '@/lib/team-chat/room-guard'
import { MAX_PINS, NEEDS_110 } from '@/lib/team-chat/prefs'

async function listPins(roomId: string) {
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('team_messages')
    .select('id, content, attachments, sender_id, created_at, pinned_at, pinned_by')
    .eq('room_id', roomId)
    .not('pinned_at', 'is', null)
    .order('pinned_at', { ascending: false })
    .limit(MAX_PINS)
  if (error) throw new Error(error.message)
  const ids = Array.from(new Set((data ?? []).flatMap((m) => [m.sender_id, m.pinned_by].filter(Boolean) as string[])))
  const { data: people } = ids.length
    ? await db.from('profiles').select('user_id, full_name').in('user_id', ids)
    : { data: [] as { user_id: string; full_name: string }[] }
  const name = new Map((people ?? []).map((p) => [p.user_id as string, (p.full_name as string) || 'Teammate']))
  return (data ?? []).map((m) => ({
    ...m,
    sender_name: name.get(m.sender_id as string) || 'Teammate',
    pinned_by_name: m.pinned_by ? name.get(m.pinned_by as string) || 'Teammate' : null,
  }))
}

// GET /api/team-chat/rooms/<roomId>/pins → { ready, pins } (newest pin first, up to 3)
export async function GET(_request: Request, { params }: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await params
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  if (!(await visibleRoom(caller, roomId))) return NextResponse.json({ error: 'Room not found' }, { status: 404 })
  if (!(await phase3Ready())) return NextResponse.json({ ready: false, pins: [] })
  try {
    return NextResponse.json({ ready: true, pins: await listPins(roomId) })
  } catch (e) {
    console.error('[team-chat/pins]', e)
    return NextResponse.json({ error: 'Could not load pins' }, { status: 500 })
  }
}

// POST /api/team-chat/rooms/<roomId>/pins { message_id, pinned: boolean }
// Anyone in the chat can pin or unpin. A 4th pin replaces the oldest (WhatsApp).
export async function POST(request: Request, { params }: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await params
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  const body = (await request.json().catch(() => ({}))) as { message_id?: unknown; pinned?: unknown }
  const messageId = typeof body.message_id === 'string' ? body.message_id : ''
  if (!messageId || typeof body.pinned !== 'boolean') return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  if (!(await visibleRoom(caller, roomId))) return NextResponse.json({ error: 'Room not found' }, { status: 404 })
  if (!(await phase3Ready())) return NextResponse.json({ error: NEEDS_110 }, { status: 409 })

  const db = supabaseAdmin()
  const { data: msg } = await db.from('team_messages').select('id, pinned_at').eq('id', messageId).eq('room_id', roomId).maybeSingle()
  if (!msg) return NextResponse.json({ error: 'Message not found' }, { status: 404 })

  try {
    if (body.pinned && !msg.pinned_at) {
      const current = await listPins(roomId)
      // Make room: unpin the oldest beyond the limit.
      const drop = current.slice(MAX_PINS - 1).map((p) => p.id as string)
      if (drop.length) {
        const { error } = await db.from('team_messages').update({ pinned_at: null, pinned_by: null }).in('id', drop).eq('room_id', roomId)
        if (error) throw new Error(error.message)
      }
      const { error } = await db
        .from('team_messages')
        .update({ pinned_at: new Date().toISOString(), pinned_by: caller.userId })
        .eq('id', messageId)
        .eq('room_id', roomId)
      if (error) throw new Error(error.message)
    } else if (!body.pinned && msg.pinned_at) {
      const { error } = await db.from('team_messages').update({ pinned_at: null, pinned_by: null }).eq('id', messageId).eq('room_id', roomId)
      if (error) throw new Error(error.message)
    }
    return NextResponse.json({ pins: await listPins(roomId) })
  } catch (e) {
    console.error('[team-chat/pins]', e)
    return NextResponse.json({ error: 'Could not change the pin' }, { status: 500 })
  }
}
