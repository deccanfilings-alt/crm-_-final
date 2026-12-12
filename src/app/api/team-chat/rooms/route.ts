import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { canViewRoom } from '@/lib/team-chat/room-access'

export async function GET() {
  try {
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

    // Fetch public channels (not direct messages)
    const { data: initialChannels, error: roomsError } = await supabaseAdmin()
      .from('team_rooms')
      .select('*')
      .eq('account_id', accountId)
      .or('is_direct.is.null,is_direct.eq.false')
      .order('created_at', { ascending: true })

    if (roomsError) {
      console.error('[team-chat] Error fetching channels:', roomsError)
      return NextResponse.json({ error: 'Failed to fetch channels' }, { status: 500 })
    }

    // Filter out private rooms the user cannot view
    const accessibleChannels: any[] = []
    for (const ch of initialChannels || []) {
      const allowed = await canViewRoom(supabase, ch.id)
      if (allowed) {
        accessibleChannels.push(ch)
      }
    }

    let channels = accessibleChannels

    // Auto-seed default #general channel if no channels exist yet
    if (!channels || channels.length === 0) {
      const { data: newRoom, error: seedError } = await supabaseAdmin()
        .from('team_rooms')
        .insert({
          account_id: accountId,
          name: 'general',
          description: 'Company-wide general discussions and announcements',
          created_by: user.id,
          is_direct: false,
        })
        .select()
        .single()

      if (!seedError && newRoom) {
        channels = [newRoom]
      }
    }

    // Fetch unread counts per room for the current user
    const { data: unreadRows } = await supabase.rpc('team_chat_unread_counts')
    const unreadMap = new Map<string, { unread: number; last_read_at: string | null }>(
      (unreadRows || []).map((u: any) => [
        u.room_id,
        { unread: Number(u.unread || 0), last_read_at: u.last_read_at },
      ])
    )

    // Fetch latest message for each channel
    const channelsWithLastMessage = await Promise.all(
      (channels || []).map(async (room: any) => {
        const { data: lastMsg } = await supabaseAdmin()
          .from('team_messages')
          .select('content, created_at, sender_id')
          .eq('room_id', room.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()

        let senderName: string | undefined
        if (lastMsg?.sender_id) {
          const { data: senderProf } = await supabaseAdmin()
            .from('profiles')
            .select('full_name')
            .eq('user_id', lastMsg.sender_id)
            .maybeSingle()
          senderName = senderProf?.full_name || undefined
        }

        const unreadInfo = unreadMap.get(room.id) || { unread: 0, last_read_at: null }
        return {
          ...room,
          is_direct: false,
          unread_count: unreadInfo.unread,
          last_read_at: unreadInfo.last_read_at,
          last_message: lastMsg
            ? {
                content: lastMsg.content,
                sender_name: senderName,
                created_at: lastMsg.created_at,
              }
            : null,
        }
      })
    )

    // Fetch all other teammates in the organization for starting DMs
    const { data: teamMembers } = await supabaseAdmin()
      .from('profiles')
      .select('user_id, full_name, avatar_url, account_role, agent_status, email')
      .eq('account_id', accountId)
      .neq('user_id', user.id)

    const teammateMap = new Map((teamMembers || []).map((t: any) => [t.user_id, t]))

    // Fetch direct messages where user is a participant
    const { data: rawDmRooms } = await supabaseAdmin()
      .from('team_rooms')
      .select('*')
      .eq('account_id', accountId)
      .eq('is_direct', true)
      .contains('dm_user_ids', [user.id])
      .order('updated_at', { ascending: false })

    const directMessages = await Promise.all(
      (rawDmRooms || []).map(async (dmRoom: any) => {
        const partnerId = (dmRoom.dm_user_ids || []).find((uid: string) => uid !== user.id)
        const partner = teammateMap.get(partnerId) || null

        const { data: lastMsg } = await supabaseAdmin()
          .from('team_messages')
          .select('content, created_at, sender_id')
          .eq('room_id', dmRoom.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()

        const unreadInfo = unreadMap.get(dmRoom.id) || { unread: 0, last_read_at: null }
        return {
          ...dmRoom,
          is_direct: true,
          unread_count: unreadInfo.unread,
          last_read_at: unreadInfo.last_read_at,
          dm_partner: partner,
          last_message: lastMsg || null,
        }
      })
    )

    // Newest activity first (last message, else when the chat was made), so a
    // chat with a new message is on top after a reload too. team_rooms.updated_at
    // is not changed by new messages, so it can't be used for this.
    const lastActivity = (r: any) => Date.parse(r.last_message?.created_at || r.created_at || 0) || 0
    const byActivity = (a: any, b: any) => lastActivity(b) - lastActivity(a)
    channelsWithLastMessage.sort(byActivity)
    directMessages.sort(byActivity)

    return NextResponse.json({
      rooms: channelsWithLastMessage,
      directMessages,
      teammates: teamMembers || [],
      userRole: profile?.account_role || 'agent',
    })
  } catch (error) {
    console.error('[team-chat] GET rooms unexpected error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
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
    const accountRole = profile?.account_role as string | undefined
    if (!accountId) {
      return NextResponse.json({ error: 'No account linked' }, { status: 403 })
    }

    // STRICT OWNER/ADMIN GATE: Only owner and admin can create rooms
    if (accountRole !== 'owner' && accountRole !== 'admin') {
      return NextResponse.json(
        { error: 'Only Account Owners and Team Leaders can create chat rooms.' },
        { status: 403 }
      )
    }

    const body = await request.json()
    const { description } = body
    let { name } = body

    if (!name || typeof name !== 'string') {
      return NextResponse.json({ error: 'Room name is required' }, { status: 400 })
    }

    // Format room name: remove leading #, lowercase, replace spaces with hyphens, allow alphanumeric and hyphens
    name = name.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-')
    if (!name) {
      return NextResponse.json({ error: 'Valid room name is required' }, { status: 400 })
    }

    // Check if room name already exists in account
    const { data: existing } = await supabaseAdmin()
      .from('team_rooms')
      .select('id')
      .eq('account_id', accountId)
      .eq('name', name)
      .maybeSingle()

    if (existing) {
      return NextResponse.json(
        { error: `A room named #${name} already exists.` },
        { status: 409 }
      )
    }

    const { data: room, error: insertError } = await supabaseAdmin()
      .from('team_rooms')
      .insert({
        account_id: accountId,
        name,
        description: description?.trim() || null,
        created_by: user.id,
      })
      .select()
      .single()

    if (insertError || !room) {
      console.error('[team-chat] Room creation failed:', insertError)
      return NextResponse.json({ error: 'Failed to create room' }, { status: 500 })
    }

    return NextResponse.json({ success: true, room })
  } catch (error) {
    console.error('[team-chat] POST room unexpected error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
