import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { canViewRoom } from '@/lib/team-chat/room-access'

// Read state for a team chat room.
//   POST  I have read this room up to now. Returns { last_read_at }.
//   GET   Everyone else's read time here, for "Seen" under my latest message
//         (docs/notifications.md, "Team chat: Seen"). Staff are told in the
//         chat itself that others can see when they've read a message.

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ roomId: string }> }
) {
  try {
    const { roomId } = await params
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!(await canViewRoom(supabase, roomId))) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }

    const admin = supabaseAdmin()
    const { data: room } = await admin.from('team_rooms').select('account_id').eq('id', roomId).maybeSingle()
    if (!room) return NextResponse.json({ error: 'Room not found' }, { status: 404 })

    // team_room_reads RLS only shows your own row, so read with the admin
    // client, then keep current members of this account only.
    const [{ data: reads, error }, { data: members }] = await Promise.all([
      admin.from('team_room_reads').select('user_id, last_read_at').eq('room_id', roomId),
      admin.from('profiles').select('user_id').eq('account_id', room.account_id),
    ])
    if (error) throw error
    const inAccount = new Set((members ?? []).map((m: { user_id: string }) => m.user_id))
    const result = (reads ?? []).filter(
      (r: { user_id: string }) => r.user_id !== user.id && inAccount.has(r.user_id)
    )
    return NextResponse.json({ reads: result })
  } catch (err) {
    console.error('[team-chat] Failed to load read state:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ roomId: string }> }
) {
  try {
    const { roomId } = await params
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const hasAccess = await canViewRoom(supabase, roomId)
    if (!hasAccess) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }

    const now = new Date().toISOString()
    // Upsert read state
    await supabaseAdmin()
      .from('team_room_reads')
      .upsert(
        {
          room_id: roomId,
          user_id: user.id,
          last_read_at: now,
        },
        { onConflict: 'room_id,user_id' }
      )

    // Mark room notifications read
    await supabaseAdmin()
      .from('notifications')
      .update({ read: true })
      .eq('user_id', user.id)
      .eq('read', false)
      .contains('metadata', { room_id: roomId })

    return NextResponse.json({ last_read_at: now })
  } catch (err: any) {
    console.error('[team-chat] Failed to mark room read:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
