import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { canViewRoom } from '@/lib/team-chat/room-access'

const LIMIT = 500

// GET /api/team-chat/rooms/<roomId>/media
//
// Every message in the chat that has files or links (newest 500), for the
// "Media, files and links" panel. Same access rule as reading the chat.
export async function GET(_request: Request, { params }: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('account_id').eq('user_id', user.id).maybeSingle()
  const accountId = profile?.account_id as string | undefined
  if (!accountId) return NextResponse.json({ error: 'No account linked' }, { status: 403 })

  const admin = supabaseAdmin()
  const { data: room } = await admin.from('team_rooms').select('id').eq('id', roomId).eq('account_id', accountId).maybeSingle()
  if (!room || !(await canViewRoom(supabase, roomId))) {
    return NextResponse.json({ error: 'Room not found' }, { status: 404 })
  }

  const cols = 'id, room_id, account_id, sender_id, content, attachments, created_at, updated_at'
  const [withFiles, withLinks] = await Promise.all([
    admin
      .from('team_messages')
      .select(cols)
      .eq('room_id', roomId)
      // a non-empty array of attachment objects
      .filter('attachments', 'cs', '[{}]')
      .order('created_at', { ascending: false })
      .limit(LIMIT),
    admin
      .from('team_messages')
      .select(cols)
      .eq('room_id', roomId)
      .ilike('content', '%http%')
      .order('created_at', { ascending: false })
      .limit(LIMIT),
  ])
  if (withFiles.error || withLinks.error) {
    console.error('[team-chat/media]', withFiles.error || withLinks.error)
    return NextResponse.json({ error: 'Could not load files' }, { status: 500 })
  }

  const byId = new Map<string, Record<string, unknown>>()
  for (const row of [...(withFiles.data ?? []), ...(withLinks.data ?? [])]) byId.set(row.id as string, row)
  const messages = Array.from(byId.values()).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
  const partial = (withFiles.data?.length ?? 0) >= LIMIT || (withLinks.data?.length ?? 0) >= LIMIT

  return NextResponse.json({ messages, partial })
}
