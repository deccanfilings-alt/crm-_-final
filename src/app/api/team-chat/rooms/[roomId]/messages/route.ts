import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { canViewRoom } from '@/lib/team-chat/room-access'
import { buildNotificationRows } from '@/lib/team-chat/mentions'
import { insertNotifications } from '@/lib/notifications/insert'
import { notifyRoomMessage } from '@/lib/team-chat/notify'
import { phase4Ready, refreshThreadCounts } from '@/lib/team-chat/room-guard'
import { MAX_THREAD_REPLIES, NEEDS_111, threadAudience } from '@/lib/team-chat/threads'

const UUID = /^[0-9a-f-]{36}$/i

export async function GET(
  request: Request,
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

    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id')
      .eq('user_id', user.id)
      .maybeSingle()

    const accountId = profile?.account_id as string | undefined
    if (!accountId) {
      return NextResponse.json({ error: 'No account linked' }, { status: 403 })
    }

    // Verify room belongs to this account
    const { data: room, error: roomErr } = await supabaseAdmin()
      .from('team_rooms')
      .select('id, account_id, name, description')
      .eq('id', roomId)
      .eq('account_id', accountId)
      .maybeSingle()

    if (roomErr || !room) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }

    const hasAccess = await canViewRoom(supabase, roomId)
    if (!hasAccess) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }

    // Query params for pagination and live refreshes
    const url = new URL(request.url)
    const limitParam = parseInt(url.searchParams.get('limit') || '50', 10)
    const limit = Math.min(Math.max(isNaN(limitParam) ? 50 : limitParam, 1), 100)
    const before = url.searchParams.get('before')
    const idsParam = url.searchParams.get('ids')
    const threadParam = url.searchParams.get('thread')
    // Migration 111: thread replies live in their thread, not in the main chat.
    const p4 = await phase4Ready()

    let messages: any[] = []
    let has_more = false
    let threadRoot: any = null

    if (threadParam) {
      if (!p4) return NextResponse.json({ error: NEEDS_111 }, { status: 409 })
      if (!UUID.test(threadParam)) return NextResponse.json({ error: 'Message not found' }, { status: 404 })
      const { data: root } = await supabaseAdmin()
        .from('team_messages')
        .select('*')
        .eq('id', threadParam)
        .eq('room_id', roomId)
        .is('thread_id', null)
        .maybeSingle()
      if (!root) return NextResponse.json({ error: 'Message not found' }, { status: 404 })
      const { data: replies, error: thErr } = await supabaseAdmin()
        .from('team_messages')
        .select('*')
        .eq('thread_id', root.id)
        .order('created_at', { ascending: true })
        .limit(MAX_THREAD_REPLIES)
      if (thErr) {
        console.error('[team-chat] Error fetching thread:', thErr)
        return NextResponse.json({ error: 'Failed to fetch messages' }, { status: 500 })
      }
      threadRoot = root
      messages = [root, ...(replies || [])]
      // Opening the thread reads its alert.
      void supabaseAdmin()
        .from('notifications')
        .update({ read: true })
        .eq('user_id', user.id)
        .eq('type', 'team_thread')
        .eq('read', false)
        .eq('metadata->>thread_id', root.id)
        .then(({ error }) => {
          if (error) console.error('[team-chat] thread alert not read:', error.message)
        })
    } else if (idsParam) {
      const requestedIds = idsParam
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 20)

      if (requestedIds.length > 0) {
        const { data: idRows, error: idErr } = await supabaseAdmin()
          .from('team_messages')
          .select('*')
          .eq('room_id', roomId)
          .in('id', requestedIds)
          .order('created_at', { ascending: true })

        if (idErr) {
          console.error('[team-chat] Error fetching messages by IDs:', idErr)
          return NextResponse.json({ error: 'Failed to fetch messages' }, { status: 500 })
        }
        messages = idRows || []
      }
      has_more = false
    } else {
      let q = supabaseAdmin()
        .from('team_messages')
        .select('*')
        .eq('room_id', roomId)
        .order('created_at', { ascending: false })
        .limit(limit + 1)

      if (p4) q = q.is('thread_id', null)
      if (before) {
        q = q.lt('created_at', before)
      }

      const { data: rawRows, error: msgError } = await q
      if (msgError) {
        console.error('[team-chat] Error fetching messages:', msgError)
        return NextResponse.json({ error: 'Failed to fetch messages' }, { status: 500 })
      }

      const rows = rawRows || []
      has_more = rows.length > limit
      const pageRows = rows.slice(0, limit)
      messages = pageRows.reverse()
    }

    // Resolve reply quotes that might not be in the current batch
    const msgMap = new Map(messages.map((m: any) => [m.id, m]))
    const missingReplyIds = Array.from(
      new Set(
        messages
          .map((m: any) => m.reply_to_id)
          .filter((rid: string | null) => rid && !msgMap.has(rid))
      )
    )

    const extraSenderIds: string[] = []
    if (missingReplyIds.length > 0) {
      const { data: replyRows } = await supabaseAdmin()
        .from('team_messages')
        .select('*')
        .eq('room_id', roomId)
        .in('id', missingReplyIds)

      for (const rm of replyRows || []) {
        msgMap.set(rm.id, rm)
        if (rm.sender_id) {
          extraSenderIds.push(rm.sender_id)
        }
      }
    }

    // Collect sender IDs (including quoted reply senders) and tagged contact IDs
    const senderIds = Array.from(
      new Set([...messages.map((m: any) => m.sender_id), ...extraSenderIds].filter(Boolean))
    )
    const allTaggedContactIds = Array.from(
      new Set(
        messages
          .flatMap((m: any) => m.tagged_contact_ids || [])
          .filter(Boolean)
      )
    )
    const messageIds = messages.map((m: any) => m.id)

    // Fetch senders' profiles
    const { data: senders } = senderIds.length > 0
      ? await supabaseAdmin()
          .from('profiles')
          .select('user_id, full_name, avatar_url, account_role, email')
          .in('user_id', senderIds)
      : { data: [] }
    const senderMap = new Map((senders || []).map((s: any) => [s.user_id, s]))

    // Fetch tagged contacts with their primary conversation ID (for direct WhatsApp chat links)
    let contactMap = new Map<string, any>()
    if (allTaggedContactIds.length > 0) {
      const { data: contacts } = await supabaseAdmin()
        .from('contacts')
        .select('id, name, phone, email, avatar_url')
        .in('id', allTaggedContactIds)
        .eq('account_id', accountId)

      const { data: convs } = await supabaseAdmin()
        .from('conversations')
        .select('id, contact_id')
        .in('contact_id', allTaggedContactIds)
        .eq('account_id', accountId)

      const convMap = new Map((convs || []).map((c: any) => [c.contact_id, c.id]))

      contactMap = new Map(
        (contacts || []).map((c: any) => [
          c.id,
          {
            id: c.id,
            name: c.name,
            phone: c.phone,
            email: c.email,
            avatar_url: c.avatar_url,
            conversation_id: convMap.get(c.id) || null,
          },
        ])
      )
    }

    // Fetch reactions
    const { data: reactions } = messageIds.length > 0
      ? await supabaseAdmin()
          .from('team_message_reactions')
          .select('*')
          .in('message_id', messageIds)
      : { data: [] }

    // Migration 111: the task made from each message, and my pending reminders.
    const taskMap = new Map<string, any>()
    const reminderMap = new Map<string, string>()
    if (p4 && messageIds.length > 0) {
      const [{ data: tasks }, { data: reminders }] = await Promise.all([
        supabaseAdmin()
          .from('action_items')
          .select('id, title, status, assignee_id, target_date, team_message_id, created_at')
          .eq('account_id', accountId)
          .in('team_message_id', messageIds)
          .order('created_at', { ascending: true }),
        supabaseAdmin()
          .from('team_message_reminders')
          .select('message_id, remind_at')
          .eq('user_id', user.id)
          .is('sent_at', null)
          .in('message_id', messageIds),
      ])
      const assigneeIds = Array.from(new Set((tasks || []).map((t: any) => t.assignee_id).filter(Boolean)))
      const { data: assignees } = assigneeIds.length
        ? await supabaseAdmin().from('profiles').select('user_id, full_name').in('user_id', assigneeIds)
        : { data: [] }
      const nameMap = new Map((assignees || []).map((a: any) => [a.user_id, a.full_name]))
      // The latest task wins when a message was made into more than one.
      for (const t of tasks || []) {
        taskMap.set(t.team_message_id, {
          id: t.id,
          title: t.title,
          status: t.status,
          assignee_id: t.assignee_id,
          assignee_name: nameMap.get(t.assignee_id) || null,
          target_date: t.target_date,
        })
      }
      for (const r of reminders || []) reminderMap.set(r.message_id, r.remind_at)
    }

    const reactionsMap = new Map<string, any[]>()
    for (const r of reactions || []) {
      const list = reactionsMap.get(r.message_id) || []
      list.push(r)
      reactionsMap.set(r.message_id, list)
    }

    // Enrich messages
    const enrichedMessages = messages.map((m: any) => {
      const replyMsg = m.reply_to_id ? msgMap.get(m.reply_to_id) : null
      const replySender = replyMsg ? senderMap.get(replyMsg.sender_id) : null
      const reply_to = replyMsg
        ? {
            id: replyMsg.id,
            content: replyMsg.content,
            sender_name: replySender?.full_name || 'Teammate',
          }
        : null
      const sender = senderMap.get(m.sender_id) || {
        user_id: m.sender_id,
        full_name: 'Team Member',
      }
      const tagged_contacts = (m.tagged_contact_ids || [])
        .map((cid: string) => contactMap.get(cid))
        .filter(Boolean)

      return {
        ...m,
        sender,
        reactions: reactionsMap.get(m.id) || [],
        reply_to,
        tagged_contacts,
        task: taskMap.get(m.id) || null,
        my_reminder_at: reminderMap.get(m.id) || null,
      }
    })

    if (threadRoot) {
      return NextResponse.json({
        room,
        root: enrichedMessages[0],
        messages: enrichedMessages.slice(1),
        has_more: false,
      })
    }

    return NextResponse.json({
      room,
      messages: enrichedMessages,
      has_more,
    })
  } catch (error) {
    console.error('[team-chat] GET room messages unexpected error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(
  request: Request,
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

    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id, full_name, avatar_url, account_role')
      .eq('user_id', user.id)
      .maybeSingle()

    const accountId = profile?.account_id as string | undefined
    if (!accountId) {
      return NextResponse.json({ error: 'No account linked' }, { status: 403 })
    }

    // Verify room belongs to this account
    const { data: room, error: roomErr } = await supabaseAdmin()
      .from('team_rooms')
      .select('id, name, is_direct, dm_user_ids, is_private')
      .eq('id', roomId)
      .eq('account_id', accountId)
      .maybeSingle()

    if (roomErr || !room) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }

    const hasAccess = await canViewRoom(supabase, roomId)
    if (!hasAccess) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }

    const body = await request.json()
    const {
      content,
      attachments,
      mentioned_user_ids,
      tagged_contact_ids,
      reply_to_id,
      thread_id,
    } = body

    if (!content || typeof content !== 'string' || !content.trim()) {
      return NextResponse.json({ error: 'Message content is required' }, { status: 400 })
    }

    const trimmedContent = content.trim()

    // A reply inside a thread (migration 111). Replying to a reply goes to the same thread.
    let threadRootId: string | null = null
    let threadRootSender: string | null = null
    if (thread_id) {
      if (typeof thread_id !== 'string' || !UUID.test(thread_id)) {
        return NextResponse.json({ error: 'Message not found' }, { status: 404 })
      }
      if (!(await phase4Ready())) return NextResponse.json({ error: NEEDS_111 }, { status: 409 })
      const { data: root } = await supabaseAdmin()
        .from('team_messages')
        .select('id, thread_id, sender_id')
        .eq('id', thread_id)
        .eq('room_id', roomId)
        .maybeSingle()
      if (!root) return NextResponse.json({ error: 'Message not found' }, { status: 404 })
      threadRootId = root.thread_id || root.id
      if (root.thread_id) {
        const { data: top } = await supabaseAdmin()
          .from('team_messages')
          .select('sender_id')
          .eq('id', root.thread_id)
          .maybeSingle()
        threadRootSender = top?.sender_id || null
      } else {
        threadRootSender = root.sender_id
      }
    }

    // Resolve broadcast mentions (@channel, @everyone, @here)
    const hasChannelMention = /@channel\b/i.test(trimmedContent)
    const hasEveryoneMention = /@everyone\b/i.test(trimmedContent)
    const hasHereMention = /@here\b/i.test(trimmedContent)

    let finalMentionedIds: string[] = Array.isArray(mentioned_user_ids)
      ? [...mentioned_user_ids]
      : []

    if (hasChannelMention || hasEveryoneMention || hasHereMention) {
      const { data: teamProfiles } = await supabaseAdmin()
        .from('profiles')
        .select('user_id, agent_status')
        .eq('account_id', accountId)

      if (teamProfiles && teamProfiles.length > 0) {
        if (hasHereMention && !hasChannelMention && !hasEveryoneMention) {
          const onlineIds = teamProfiles
            .filter((p: any) => p.agent_status === 'online')
            .map((p: any) => p.user_id)
          finalMentionedIds.push(...onlineIds)
        } else {
          finalMentionedIds.push(...teamProfiles.map((p: any) => p.user_id))
        }
      }
    }

    finalMentionedIds = Array.from(new Set(finalMentionedIds.filter(Boolean)))

    // Insert message into database
    const { data: message, error: insertError } = await supabaseAdmin()
      .from('team_messages')
      .insert({
        room_id: roomId,
        account_id: accountId,
        sender_id: user.id,
        content: trimmedContent,
        attachments: Array.isArray(attachments) ? attachments : [],
        mentioned_user_ids: finalMentionedIds,
        tagged_contact_ids: Array.isArray(tagged_contact_ids) ? tagged_contact_ids : [],
        reply_to_id: reply_to_id || null,
        ...(threadRootId ? { thread_id: threadRootId } : {}),
      })
      .select()
      .single()

    if (insertError || !message) {
      console.error('[team-chat] Failed to insert message:', insertError)
      return NextResponse.json({ error: 'Failed to send message' }, { status: 500 })
    }

    // Thread reply: the first message shows the new count; only the people in
    // the thread hear about it.
    let audience: string[] | undefined
    if (threadRootId) {
      await refreshThreadCounts(threadRootId)
      const { data: repliers } = await supabaseAdmin()
        .from('team_messages')
        .select('sender_id')
        .eq('thread_id', threadRootId)
        .limit(500)
      audience = threadAudience(threadRootSender, (repliers || []).map((r: any) => r.sender_id), user.id)
    }

    // Everyone in the chat gets one grouped alert per chat (direct and channels),
    // in the background; the @mentioned get the mention alert below instead.
    void notifyRoomMessage(supabaseAdmin(), {
      threadId: threadRootId,
      audience,
      accountId,
      roomId,
      roomName: room.name,
      isDirect: Boolean(room.is_direct),
      isPrivate: Boolean(room.is_private),
      dmUserIds: room.dm_user_ids,
      senderId: user.id,
      senderName: profile?.full_name || 'Teammate',
      content: trimmedContent,
      messageId: message.id,
      mentionedUserIds: finalMentionedIds,
    })

    // Mention alerts (channels only; direct messages are covered above)
    try {
      const notificationRows = room.is_direct ? [] : buildNotificationRows({
        accountId,
        senderId: user.id,
        senderName: profile?.full_name || 'Teammate',
        roomId,
        roomName: room.name,
        isDirect: Boolean(room.is_direct),
        dmUserIds: room.dm_user_ids,
        mentionedUserIds: finalMentionedIds,
        content: trimmedContent,
        messageId: message.id,
      })

      if (notificationRows.length > 0) {
        let finalRows = notificationRows
        if (room.is_private) {
          const { data: members } = await supabaseAdmin()
            .from('team_room_members')
            .select('user_id')
            .eq('room_id', roomId)
            .in('user_id', notificationRows.map((r) => r.user_id))
          const allowedUsers = new Set((members || []).map((m: any) => m.user_id))
          finalRows = notificationRows.filter((r) => allowedUsers.has(r.user_id))
        }

        if (finalRows.length > 0) {
          await insertNotifications(supabaseAdmin(), finalRows)
        }
      }
    } catch (notifErr) {
      console.error('[team-chat] Failed to create notifications:', notifErr)
    }

    // Resolve tagged contacts info if any
    let tagged_contacts: any[] = []
    if (message.tagged_contact_ids && message.tagged_contact_ids.length > 0) {
      const { data: contacts } = await supabaseAdmin()
        .from('contacts')
        .select('id, name, phone, email, avatar_url')
        .in('id', message.tagged_contact_ids)
        .eq('account_id', accountId)

      const { data: convs } = await supabaseAdmin()
        .from('conversations')
        .select('id, contact_id')
        .in('contact_id', message.tagged_contact_ids)
        .eq('account_id', accountId)

      const convMap = new Map((convs || []).map((c: any) => [c.contact_id, c.id]))

      tagged_contacts = (contacts || []).map((c: any) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
        avatar_url: c.avatar_url,
        conversation_id: convMap.get(c.id) || null,
      }))
    }

    const enriched = {
      ...message,
      sender: {
        user_id: user.id,
        full_name: profile?.full_name || 'Team Member',
        avatar_url: profile?.avatar_url || null,
        account_role: profile?.account_role || 'agent',
      },
      reactions: [],
      tagged_contacts,
    }

    return NextResponse.json({ success: true, message: enriched })
  } catch (error) {
    console.error('[team-chat] POST room message unexpected error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  request: Request,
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

    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id, account_role')
      .eq('user_id', user.id)
      .maybeSingle()

    const accountId = profile?.account_id as string | undefined
    if (!accountId) {
      return NextResponse.json({ error: 'No account linked' }, { status: 403 })
    }

    // Extract message ID from query string or request body
    const url = new URL(request.url)
    let messageId = url.searchParams.get('messageId')
    if (!messageId) {
      try {
        const body = await request.json()
        messageId = body?.messageId || body?.id
      } catch {
        // body might be empty if query param was intended
      }
    }

    if (!messageId) {
      return NextResponse.json({ error: 'Message ID is required' }, { status: 400 })
    }

    // Verify message exists in this room and account
    const p4 = await phase4Ready()
    const { data: message, error: fetchErr } = await supabaseAdmin()
      .from('team_messages')
      .select((p4 ? 'id, sender_id, account_id, room_id, thread_id' : 'id, sender_id, account_id, room_id') as 'id, sender_id, account_id, room_id')
      .eq('id', messageId)
      .eq('room_id', roomId)
      .eq('account_id', accountId)
      .maybeSingle()

    if (fetchErr || !message) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 })
    }

    const hasAccess = await canViewRoom(supabase, message.room_id)
    if (!hasAccess) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }

    // Author or admin/owner can delete
    const isAuthor = message.sender_id === user.id
    const isAdminOrOwner = profile?.account_role === 'owner' || profile?.account_role === 'admin'

    if (!isAuthor && !isAdminOrOwner) {
      return NextResponse.json(
        { error: 'You do not have permission to delete this message' },
        { status: 403 }
      )
    }

    const { error: delErr } = await supabaseAdmin()
      .from('team_messages')
      .delete()
      .eq('id', messageId)

    if (delErr) {
      console.error('[team-chat] Failed to delete message:', delErr)
      return NextResponse.json({ error: 'Failed to delete message' }, { status: 500 })
    }

    const threadOf = (message as { thread_id?: string | null }).thread_id
    if (threadOf) await refreshThreadCounts(threadOf)

    return NextResponse.json({ success: true, messageId, thread_id: threadOf || null })
  } catch (error) {
    console.error('[team-chat] DELETE room message unexpected error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}


export async function PATCH(
  request: Request,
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

    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id, account_role')
      .eq('user_id', user.id)
      .maybeSingle()

    const accountId = profile?.account_id as string | undefined
    if (!accountId) {
      return NextResponse.json({ error: 'No account linked' }, { status: 403 })
    }

    const body = await request.json()
    const { messageId, content } = body

    if (!messageId || !content || typeof content !== 'string' || !content.trim()) {
      return NextResponse.json({ error: 'Message ID and content are required' }, { status: 400 })
    }

    const { data: existing } = await supabaseAdmin()
      .from('team_messages')
      .select('id, sender_id, room_id')
      .eq('id', messageId)
      .eq('room_id', roomId)
      .maybeSingle()

    if (!existing) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 })
    }

    const hasAccess = await canViewRoom(supabase, existing.room_id)
    if (!hasAccess) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }

    if (existing.sender_id !== user.id) {
      return NextResponse.json(
        { error: 'Only the author can edit a message.' },
        { status: 403 }
      )
    }

    const { data: updated, error } = await supabaseAdmin()
      .from('team_messages')
      .update({ content: content.trim(), updated_at: new Date().toISOString() })
      .eq('id', messageId)
      .select()
      .single()

    if (error) throw error

    return NextResponse.json({ success: true, message: updated })
  } catch (error: any) {
    console.error('[team-chat] PATCH message error:', error)
    return NextResponse.json({ error: error.message || 'Failed to edit message' }, { status: 500 })
  }
}
