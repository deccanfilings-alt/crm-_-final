import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { cleanQuery, ilikePattern, type SearchHit } from '@/lib/team-chat/search'
import { phase4Ready } from '@/lib/team-chat/room-guard'

const LIMIT = 50
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// GET /api/team-chat/search?q=<text>[&room=<roomId>]
//
// Messages containing the text, newest first (50), in every chat the caller
// can see, or in one chat. Runs as the caller, so the database's own rule
// (can_view_team_room: DMs only for the two people, private rooms only for
// members and admins) decides what can be found.
export async function GET(request: Request) {
  const url = new URL(request.url)
  const q = cleanQuery(url.searchParams.get('q'))
  if (!q) return NextResponse.json({ results: [], query: '' })
  const room = url.searchParams.get('room')
  if (room && !UUID_RE.test(room)) return NextResponse.json({ error: 'Bad room' }, { status: 400 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('account_id').eq('user_id', user.id).maybeSingle()
  const accountId = profile?.account_id as string | undefined
  if (!accountId) return NextResponse.json({ error: 'No account linked' }, { status: 403 })

  // Migration 111: a hit inside a thread opens that thread.
  const cols = (await phase4Ready()) ? 'id, room_id, sender_id, content, created_at, thread_id' : 'id, room_id, sender_id, content, created_at'
  let query = supabase
    .from('team_messages')
    .select(cols as 'id, room_id, sender_id, content, created_at')
    .eq('account_id', accountId)
    .ilike('content', ilikePattern(q))
    .neq('content', '[Attachment]')
    .order('created_at', { ascending: false })
    .limit(LIMIT)
  if (room) query = query.eq('room_id', room)
  const { data: rows, error } = await query
  if (error) {
    console.error('[team-chat/search]', error)
    return NextResponse.json({ error: 'Search failed' }, { status: 500 })
  }
  const messages = rows ?? []
  if (messages.length === 0) return NextResponse.json({ results: [], query: q })

  // Chat names (same visibility rule) and people's names.
  const roomIds = Array.from(new Set(messages.map((m) => m.room_id as string)))
  const { data: rooms } = await supabase.from('team_rooms').select('id, name, is_direct, dm_user_ids').in('id', roomIds)
  const peopleIds = new Set<string>(messages.map((m) => m.sender_id as string))
  for (const r of rooms ?? []) for (const id of (r.dm_user_ids as string[] | null) ?? []) peopleIds.add(id)
  // Names only, limited to this account.
  const { data: people } = await supabaseAdmin()
    .from('profiles')
    .select('user_id, full_name')
    .eq('account_id', accountId)
    .in('user_id', Array.from(peopleIds))
  const nameOf = new Map((people ?? []).map((p) => [p.user_id as string, (p.full_name as string) || 'Teammate']))
  const roomOf = new Map(
    (rooms ?? []).map((r) => {
      const partner = ((r.dm_user_ids as string[] | null) ?? []).find((id) => id !== user.id)
      const label = r.is_direct ? nameOf.get(partner ?? '') || 'Direct message' : `#${r.name}`
      return [r.id as string, { label, is_direct: Boolean(r.is_direct) }]
    }),
  )

  const results: SearchHit[] = messages
    .filter((m) => roomOf.has(m.room_id as string))
    .map((m) => ({
      id: m.id as string,
      room_id: m.room_id as string,
      room_label: roomOf.get(m.room_id as string)!.label,
      is_direct: roomOf.get(m.room_id as string)!.is_direct,
      sender_id: m.sender_id as string,
      sender_name: m.sender_id === user.id ? 'You' : nameOf.get(m.sender_id as string) || 'Teammate',
      content: (m.content as string) || '',
      created_at: m.created_at as string,
      thread_id: ((m as { thread_id?: string | null }).thread_id as string | null) ?? null,
    }))

  return NextResponse.json({ results, query: q, more: messages.length >= LIMIT })
}
