import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { chatCaller, phase3Ready, visibleRoom } from '@/lib/team-chat/room-guard'
import { NEEDS_110, muteUntil, parseMute, type RoomPref } from '@/lib/team-chat/prefs'

// GET /api/team-chat/prefs → { ready, prefs }: my mute / archive settings per chat.
export async function GET() {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  if (!(await phase3Ready())) return NextResponse.json({ ready: false, prefs: [] })
  const { data, error } = await supabaseAdmin()
    .from('team_room_prefs')
    .select('room_id, muted_until, archived_at')
    .eq('user_id', caller.userId)
  if (error) return NextResponse.json({ error: 'Could not load settings' }, { status: 500 })
  return NextResponse.json({ ready: true, prefs: (data ?? []) as RoomPref[] })
}

// PUT /api/team-chat/prefs { room_id, mute?: '8h'|'1w'|'always'|null, archived?: boolean }
export async function PUT(request: Request) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const roomId = typeof body.room_id === 'string' ? body.room_id : ''
  const mute = 'mute' in body ? parseMute(body.mute) : undefined
  const archived = typeof body.archived === 'boolean' ? body.archived : undefined
  if ('mute' in body && mute === undefined) return NextResponse.json({ error: 'Bad mute value' }, { status: 400 })
  if (mute === undefined && archived === undefined) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
  if (!(await visibleRoom(caller, roomId))) return NextResponse.json({ error: 'Room not found' }, { status: 404 })
  if (!(await phase3Ready())) return NextResponse.json({ error: NEEDS_110 }, { status: 409 })

  const db = supabaseAdmin()
  const { data: current } = await db
    .from('team_room_prefs')
    .select('room_id, muted_until, archived_at')
    .eq('user_id', caller.userId)
    .eq('room_id', roomId)
    .maybeSingle()
  const next = {
    user_id: caller.userId,
    room_id: roomId,
    muted_until: mute === undefined ? (current?.muted_until ?? null) : mute === null ? null : muteUntil(mute),
    archived_at:
      archived === undefined ? (current?.archived_at ?? null) : archived ? current?.archived_at ?? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  }
  const { error } = await db.from('team_room_prefs').upsert(next, { onConflict: 'user_id,room_id' })
  if (error) {
    console.error('[team-chat/prefs]', error)
    return NextResponse.json({ error: 'Could not save' }, { status: 500 })
  }
  return NextResponse.json({ pref: { room_id: roomId, muted_until: next.muted_until, archived_at: next.archived_at } })
}
