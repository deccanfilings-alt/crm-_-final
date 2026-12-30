import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { chatCaller, visibleRoom } from '@/lib/team-chat/room-guard'
import { CALL_ACTIONS, NEEDS_112, type CallAction } from '@/lib/team-chat/calls'
import { callsReady, inACall, loadCall, runAction } from '@/lib/team-chat/call-server'

type Ctx = { params: Promise<{ id: string }> }

async function mine(id: string, joining = false) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return { res: caller }
  if (!(await callsReady())) return { res: NextResponse.json({ error: NEEDS_112 }, { status: 409 }) }
  let call = await loadCall(id, caller.accountId)
  const notFound = { res: NextResponse.json({ error: 'Call not found' }, { status: 404 }) }
  // Only people who can still see the chat.
  if (!call || !(await visibleRoom(caller, call.room_id))) return notFound
  if (!call.people.some((p) => p.user_id === caller.userId)) {
    // A channel call: anyone in the channel may join while it's going on.
    if (!joining || !call.group || call.status === 'ended') return notFound
    if (await inACall(caller.userId)) {
      return { res: NextResponse.json({ error: "You're already in a call. Hang up first." }, { status: 409 }) }
    }
    await supabaseAdmin()
      .from('team_call_participants')
      .upsert({ call_id: call.id, user_id: caller.userId, state: 'invited' }, { onConflict: 'call_id,user_id', ignoreDuplicates: true })
    call = await loadCall(id, caller.accountId)
    if (!call) return notFound
  }
  return { caller, call }
}

// GET /api/team-chat/calls/:id → the call and who's in it
export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params
  const r = await mine(id)
  if ('res' in r) return r.res
  const ids = r.call.people.map((p) => p.user_id)
  const { data: names } = await supabaseAdmin().from('profiles').select('user_id, full_name, avatar_url').in('user_id', ids)
  const who = new Map((names ?? []).map((p) => [p.user_id as string, p]))
  return NextResponse.json({
    call: {
      id: r.call.id,
      room_id: r.call.room_id,
      kind: r.call.kind,
      status: r.call.status,
      end_reason: r.call.end_reason,
      created_at: r.call.created_at,
      answered_at: r.call.answered_at,
      started_by: r.call.started_by,
      group: r.call.group,
      people: r.call.people.map((p) => ({
        user_id: p.user_id,
        state: p.state,
        name: (who.get(p.user_id)?.full_name as string) || 'Teammate',
        avatar_url: (who.get(p.user_id)?.avatar_url as string) || null,
      })),
    },
  })
}

async function act(req: Request, { params }: Ctx) {
  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const action = body.action as CallAction
  if (!CALL_ACTIONS.includes(action)) return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  const r = await mine(id, action === 'join')
  if ('res' in r) return r.res
  const d = await runAction(r.call, action, r.caller.userId)
  if (!d.ok) return NextResponse.json({ error: d.error }, { status: d.status })
  return NextResponse.json({ status: d.change.status ?? r.call.status, end_reason: d.change.end_reason ?? r.call.end_reason })
}

// PATCH /api/team-chat/calls/:id { action: join | decline | leave | cancel | missed | ping }
export const PATCH = act
// POST does the same, for navigator.sendBeacon when a tab closes mid-call.
export const POST = act
