import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { chatCaller, phase3Ready, visibleRoom } from '@/lib/team-chat/room-guard'
import { MAX_FORWARD_TARGETS } from '@/lib/team-chat/prefs'
import { buildTeamChatPath, parseTeamChatPath } from '@/lib/team-chat/files'
import { notifyRoomMessage } from '@/lib/team-chat/notify'
import type { TeamChatAttachment } from '@/types'

const BUCKET = 'team-chat-files'

// POST /api/team-chat/forward { message_id, room_ids: string[] }
//
// Copies a message (text and files) into up to 5 other chats the caller can
// see. Files are copied into each chat's own folder, so people there can open
// them even if they aren't in the original chat. @mentions are not repeated.
export async function POST(request: Request) {
  const caller = await chatCaller()
  if (caller instanceof NextResponse) return caller
  const body = (await request.json().catch(() => ({}))) as { message_id?: unknown; room_ids?: unknown }
  const messageId = typeof body.message_id === 'string' ? body.message_id : ''
  const roomIds = Array.isArray(body.room_ids)
    ? Array.from(new Set(body.room_ids.filter((r): r is string => typeof r === 'string')))
    : []
  if (!messageId || roomIds.length === 0) return NextResponse.json({ error: 'Pick at least one chat' }, { status: 400 })
  if (roomIds.length > MAX_FORWARD_TARGETS)
    return NextResponse.json({ error: `Forward to at most ${MAX_FORWARD_TARGETS} chats at a time` }, { status: 400 })

  const db = supabaseAdmin()
  const { data: source } = await db
    .from('team_messages')
    .select('id, room_id, account_id, content, attachments, tagged_contact_ids')
    .eq('id', messageId)
    .eq('account_id', caller.accountId)
    .maybeSingle()
  if (!source || !(await visibleRoom(caller, source.room_id as string))) {
    return NextResponse.json({ error: 'Message not found' }, { status: 404 })
  }

  const targets = await Promise.all(roomIds.map((id) => visibleRoom(caller, id)))
  if (targets.some((t) => !t)) return NextResponse.json({ error: 'One of those chats was not found' }, { status: 404 })

  const withLabel = await phase3Ready()
  const sent: { room_id: string; message_id: string }[] = []
  const failed: string[] = []

  for (const room of targets as NonNullable<(typeof targets)[number]>[]) {
    try {
      // Copy each file into this chat's folder.
      const atts: TeamChatAttachment[] = []
      for (const att of (source.attachments as TeamChatAttachment[] | null) ?? []) {
        const copy: TeamChatAttachment = { ...att }
        delete copy.url
        for (const key of ['path', 'thumb_path'] as const) {
          const from = att[key]
          if (!from) continue
          const parsed = parseTeamChatPath(from)
          if (!parsed || parsed.accountId !== caller.accountId.toLowerCase()) {
            delete copy[key]
            continue
          }
          const to = buildTeamChatPath(caller.accountId, room.id, parsed.fileName.replace(/^\d+-/, ''))
          const { error } = await db.storage.from(BUCKET).copy(from, to)
          if (error) throw new Error(`file copy failed: ${error.message}`)
          copy[key] = to
        }
        if (copy.path || att.url) atts.push(att.url && !copy.path ? { ...copy, url: att.url } : copy)
      }

      const row: Record<string, unknown> = {
        room_id: room.id,
        account_id: caller.accountId,
        sender_id: caller.userId,
        content: source.content,
        attachments: atts,
        mentioned_user_ids: [],
        tagged_contact_ids: source.tagged_contact_ids ?? [],
        reply_to_id: null,
      }
      if (withLabel) row.forwarded = true
      const { data: msg, error } = await db.from('team_messages').insert(row).select('id').single()
      if (error || !msg) throw new Error(error?.message || 'insert failed')
      sent.push({ room_id: room.id, message_id: msg.id as string })

      void notifyRoomMessage(db, {
        accountId: caller.accountId,
        roomId: room.id,
        roomName: room.name,
        isDirect: Boolean(room.is_direct),
        isPrivate: Boolean(room.is_private),
        dmUserIds: room.dm_user_ids,
        senderId: caller.userId,
        senderName: caller.fullName,
        content: `↪ ${source.content}`,
        messageId: msg.id as string,
        mentionedUserIds: [],
      })
    } catch (e) {
      console.error('[team-chat/forward]', room.id, e instanceof Error ? e.message : e)
      failed.push(room.id)
    }
  }

  if (sent.length === 0) return NextResponse.json({ error: 'Could not forward the message', failed }, { status: 500 })
  return NextResponse.json({ sent, failed })
}
