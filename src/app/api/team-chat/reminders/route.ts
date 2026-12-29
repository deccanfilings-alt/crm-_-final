import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { chatCaller, phase4Ready, visibleRoom } from '@/lib/team-chat/room-guard'
import { NEEDS_111, parseRemindAt } from '@/lib/team-chat/threads'

// "Remind me about this message" (migration 111). Only the person who sets a
// reminder gets it; the task-reminders job sends it when it's due.

const UUID = /^[0-9a-f-]{36}$/i

/** The message, if it's in a chat the caller can see. */
async function visibleMessage(caller: Awaited<ReturnType<typeof chatCaller>>, messageId: unknown) {
  if (caller instanceof NextResponse) return null
  if (typeof messageId !== 'string' || !UUID.test(messageId)) return null
  const { data: msg } = await supabaseAdmin()
    .from('team_messages')
    .select('id, room_id')
    .eq('id', messageId)
    .eq('account_id', caller.accountId)
    .maybeSingle()
  if (!msg) return null
  if (!(await visibleRoom(caller, msg.room_id as string))) return null
  return msg as { id: string; room_id: string }
}

// GET /api/team-chat/reminders → { ready, reminders: [{ message_id, room_id, remind_at }] } (my pending ones)
export async function GET() {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  if (!(await phase4Ready())) return NextResponse.json({ ready: false, reminders: [] })
  const { data, error } = await supabaseAdmin()
    .from('team_message_reminders')
    .select('message_id, room_id, remind_at')
    .eq('user_id', caller.userId)
    .is('sent_at', null)
    .order('remind_at', { ascending: true })
    .limit(200)
  if (error) return NextResponse.json({ error: 'Could not load reminders' }, { status: 500 })
  return NextResponse.json({ ready: true, reminders: data ?? [] })
}

// PUT /api/team-chat/reminders { message_id, remind_at (ISO) } - sets or moves my reminder.
export async function PUT(request: Request) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const at = parseRemindAt(body.remind_at)
  if (!at) return NextResponse.json({ error: 'Pick a time from now up to 90 days ahead' }, { status: 400 })
  const msg = await visibleMessage(caller, body.message_id)
  if (!msg) return NextResponse.json({ error: 'Message not found' }, { status: 404 })
  if (!(await phase4Ready())) return NextResponse.json({ error: NEEDS_111 }, { status: 409 })
  const { error } = await supabaseAdmin()
    .from('team_message_reminders')
    .upsert(
      {
        account_id: caller.accountId,
        user_id: caller.userId,
        message_id: msg.id,
        room_id: msg.room_id,
        remind_at: at.toISOString(),
        sent_at: null,
      },
      { onConflict: 'user_id,message_id' },
    )
  if (error) {
    console.error('[team-chat/reminders]', error)
    return NextResponse.json({ error: 'Could not save the reminder' }, { status: 500 })
  }
  return NextResponse.json({ reminder: { message_id: msg.id, room_id: msg.room_id, remind_at: at.toISOString() } })
}

// DELETE /api/team-chat/reminders?message_id=… - cancels my reminder.
export async function DELETE(request: Request) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  const messageId = new URL(request.url).searchParams.get('message_id')
  if (!messageId || !UUID.test(messageId)) return NextResponse.json({ error: 'Message not found' }, { status: 404 })
  if (!(await phase4Ready())) return NextResponse.json({ error: NEEDS_111 }, { status: 409 })
  const { error } = await supabaseAdmin()
    .from('team_message_reminders')
    .delete()
    .eq('user_id', caller.userId)
    .eq('message_id', messageId)
  if (error) return NextResponse.json({ error: 'Could not cancel the reminder' }, { status: 500 })
  return NextResponse.json({ success: true })
}
