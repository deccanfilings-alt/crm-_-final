import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { chatCaller, visibleRoom } from '@/lib/team-chat/room-guard'
import { NEEDS_112, ringOver, type CallKind } from '@/lib/team-chat/calls'
import { callIceServers, callsReady, inACall, notifyIncoming, sweepCalls, type CallRow } from '@/lib/team-chat/call-server'

// Team Chat calls (migration 112). Sound and video never pass through here:
// this only rings people and keeps the call history.

// GET /api/team-chat/calls → { ready, ice, ringing: calls ringing for me now }
export async function GET() {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  if (!(await callsReady())) return NextResponse.json({ ready: false, ice: [], ringing: [] })
  await sweepCalls(caller.accountId)
  const db = supabaseAdmin()
  const { data } = await db
    .from('team_call_participants')
    .select('call_id, team_calls!inner(id, room_id, kind, status, started_by, created_at, account_id)')
    .eq('user_id', caller.userId)
    .eq('state', 'invited')
    .eq('team_calls.status', 'ringing')
    .eq('team_calls.account_id', caller.accountId)
    .limit(5)
  const calls = ((data ?? []) as unknown as { team_calls: CallRow }[])
    .map((r) => r.team_calls)
    .filter((c) => !ringOver(c.created_at))
  const starters = Array.from(new Set(calls.map((c) => c.started_by).filter(Boolean))) as string[]
  const { data: names } = starters.length
    ? await db.from('profiles').select('user_id, full_name, avatar_url').eq('account_id', caller.accountId).in('user_id', starters)
    : { data: [] }
  const who = new Map((names ?? []).map((p) => [p.user_id as string, p]))
  return NextResponse.json({
    ready: true,
    ice: await callIceServers(),
    ringing: calls.map((c) => ({
      id: c.id,
      room_id: c.room_id,
      kind: c.kind,
      created_at: c.created_at,
      from_user: c.started_by,
      from_name: (who.get(c.started_by ?? '')?.full_name as string) || 'Teammate',
      from_avatar: (who.get(c.started_by ?? '')?.avatar_url as string) || null,
    })),
  })
}

// POST /api/team-chat/calls { room_id, kind: 'audio' | 'video' } → start a call in a direct message.
export async function POST(request: Request) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const kind: CallKind = body.kind === 'video' ? 'video' : 'audio'
  const room = typeof body.room_id === 'string' ? await visibleRoom(caller, body.room_id) : null
  if (!room) return NextResponse.json({ error: 'Chat not found' }, { status: 404 })
  if (!(await callsReady())) return NextResponse.json({ error: NEEDS_112 }, { status: 409 })
  if (!room.is_direct) return NextResponse.json({ error: 'Calls in channels come in the next update' }, { status: 400 })
  const others = (room.dm_user_ids ?? []).filter((id) => id !== caller.userId)
  if (others.length !== 1) return NextResponse.json({ error: 'Chat not found' }, { status: 404 })
  const other = others[0]

  await sweepCalls(caller.accountId)
  if (await inACall(caller.userId)) {
    return NextResponse.json({ error: "You're already in a call. Hang up first." }, { status: 409 })
  }
  const db = supabaseAdmin()
  const { data: otherProfile } = await db
    .from('profiles')
    .select('full_name, avatar_url')
    .eq('user_id', other)
    .eq('account_id', caller.accountId)
    .maybeSingle()
  if (!otherProfile) return NextResponse.json({ error: 'Chat not found' }, { status: 404 })
  const otherName = (otherProfile.full_name as string) || 'Teammate'
  if (await inACall(other)) {
    return NextResponse.json({ error: `${otherName} is on another call. Try again in a bit.`, busy: true }, { status: 409 })
  }

  const now = new Date().toISOString()
  const { data: call, error } = await db
    .from('team_calls')
    .insert({ account_id: caller.accountId, room_id: room.id, started_by: caller.userId, kind, status: 'ringing' })
    .select('*')
    .single()
  if (error || !call) {
    console.error('[calls] start:', error)
    return NextResponse.json({ error: 'Could not start the call' }, { status: 500 })
  }
  const { error: pErr } = await db.from('team_call_participants').insert([
    { call_id: call.id, user_id: caller.userId, state: 'joined', joined_at: now, last_seen_at: now },
    { call_id: call.id, user_id: other, state: 'invited' },
  ])
  if (pErr) {
    console.error('[calls] people:', pErr)
    await db.from('team_calls').update({ status: 'ended', end_reason: 'failed', ended_at: now }).eq('id', call.id)
    return NextResponse.json({ error: 'Could not start the call' }, { status: 500 })
  }
  const { error: nErr } = await notifyIncoming(call as CallRow, other, caller.fullName, null)
  if (nErr) console.error('[calls] ring alert:', nErr.message)

  return NextResponse.json({
    call: { id: call.id, room_id: room.id, kind, status: 'ringing', created_at: call.created_at },
    ice: await callIceServers(),
    peer: { user_id: other, name: otherName, avatar_url: otherProfile.avatar_url ?? null },
  })
}
