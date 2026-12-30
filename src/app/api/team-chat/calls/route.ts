import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { chatCaller, visibleRoom } from '@/lib/team-chat/room-guard'
import { NEEDS_112, isPresent, ringOver, type CallKind, type CallPerson } from '@/lib/team-chat/calls'
import { roomRecipients, withoutMuted } from '@/lib/team-chat/notify'
import { insertNotifications } from '@/lib/notifications/insert'
import type { ChatCaller, ChatRoom } from '@/lib/team-chat/room-guard'
import { callIceServers, callsReady, inACall, notifyIncoming, sweepCalls, type CallRow } from '@/lib/team-chat/call-server'

// Team Chat calls (migration 112). Sound and video never pass through here:
// this only rings people and keeps the call history.

// GET /api/team-chat/calls → { ready, ice, ringing: calls ringing for me now }
// GET /api/team-chat/calls?room=<id> → { active: the call going on in that channel, or null }
export async function GET(request: Request) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  const roomId = new URL(request.url).searchParams.get('room')
  if (!(await callsReady())) return NextResponse.json({ ready: false, ice: [], ringing: [], active: null })
  if (roomId) return activeInRoom(caller, roomId)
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
  if (!room.is_direct) return startGroupCall(caller, room, kind)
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

/** The call going on in a channel, with who's in it (for the "Join" banner). */
async function activeInRoom(caller: ChatCaller, roomId: string) {
  const room = await visibleRoom(caller, roomId)
  if (!room || room.is_direct) return NextResponse.json({ active: null })
  const db = supabaseAdmin()
  const { data: call } = await db
    .from('team_calls')
    .select('id, kind, started_by, answered_at, created_at')
    .eq('room_id', room.id)
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!call) return NextResponse.json({ active: null })
  const { data: people } = await db.from('team_call_participants').select('user_id, state, last_seen_at').eq('call_id', call.id)
  const here = ((people ?? []) as CallPerson[]).filter((p) => isPresent(p))
  if (here.length === 0) return NextResponse.json({ active: null })
  const { data: names } = await db
    .from('profiles')
    .select('user_id, full_name, avatar_url')
    .eq('account_id', caller.accountId)
    .in('user_id', here.map((p) => p.user_id))
  return NextResponse.json({
    active: {
      id: call.id,
      kind: call.kind,
      started_by: call.started_by,
      since: call.answered_at || call.created_at,
      people: (names ?? []).map((n) => ({ user_id: n.user_id, name: n.full_name || 'Teammate', avatar_url: n.avatar_url ?? null })),
    },
  })
}

/** Start a call in a channel: nobody is rung; channel members get a "Call in #gst" alert and a Join banner. */
async function startGroupCall(caller: ChatCaller, room: ChatRoom, kind: CallKind) {
  await sweepCalls(caller.accountId)
  const db = supabaseAdmin()
  const { data: going } = await db
    .from('team_calls')
    .select('id')
    .eq('room_id', room.id)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle()
  if (going) {
    return NextResponse.json({ error: 'A call is already going on here: join it', call_id: going.id }, { status: 409 })
  }
  if (await inACall(caller.userId)) {
    return NextResponse.json({ error: "You're already in a call. Hang up first." }, { status: 409 })
  }
  const now = new Date().toISOString()
  const { data: call, error } = await db
    .from('team_calls')
    .insert({ account_id: caller.accountId, room_id: room.id, started_by: caller.userId, kind, status: 'active', answered_at: now })
    .select('*')
    .single()
  if (error || !call) {
    console.error('[calls] group start:', error)
    return NextResponse.json({ error: 'Could not start the call' }, { status: 500 })
  }
  const { error: pErr } = await db
    .from('team_call_participants')
    .insert({ call_id: call.id, user_id: caller.userId, state: 'joined', joined_at: now, last_seen_at: now })
  if (pErr) {
    console.error('[calls] group people:', pErr)
    await db.from('team_calls').update({ status: 'ended', end_reason: 'failed', ended_at: now }).eq('id', call.id)
    return NextResponse.json({ error: 'Could not start the call' }, { status: 500 })
  }

  // "📞 Call in #gst" for everyone who can see the channel (not those who muted it).
  try {
    const everyone = await roomRecipients(db, {
      accountId: caller.accountId,
      roomId: room.id,
      roomName: room.name,
      isDirect: false,
      isPrivate: Boolean(room.is_private),
      dmUserIds: null,
      senderId: caller.userId,
      senderName: caller.fullName,
      content: '',
      messageId: call.id,
      mentionedUserIds: [],
    })
    const to = await withoutMuted(db, room.id, everyone)
    const what = kind === 'video' ? 'video call' : 'voice call'
    if (to.length) {
      const { error: nErr } = await insertNotifications(
        db,
        to.map((user_id) => ({
          account_id: caller.accountId,
          user_id,
          type: 'team_call_started',
          title: `${kind === 'video' ? '🎥' : '📞'} Call in #${room.name}`,
          body: `${caller.fullName} started a ${what} · Join`,
          link: `/team-chat?room=${room.id}`,
          read: false,
          metadata: { call_id: call.id, room_id: room.id, kind },
        })),
      )
      if (nErr) console.error('[calls] group alert:', nErr.message)
    }
  } catch (e) {
    console.error('[calls] group alert:', e instanceof Error ? e.message : e)
  }

  return NextResponse.json({
    call: { id: call.id, room_id: room.id, kind, status: 'active', created_at: call.created_at, group: true },
    ice: await callIceServers(),
    peer: null,
  })
}
