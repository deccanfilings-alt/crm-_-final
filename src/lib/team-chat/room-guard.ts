// Shared checks for Team Chat API routes: signed in, in an account, and able
// to see the chat (the database's can_view_team_room rule).

import { NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { createClient } from "@/lib/supabase/server"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { canViewRoom } from "./room-access"
import { isMissing110 } from "./prefs"

export interface ChatCaller {
  supabase: SupabaseClient
  userId: string
  accountId: string
  fullName: string
  role: string
}

export interface ChatRoom {
  id: string
  name: string
  is_direct: boolean | null
  is_private: boolean | null
  dm_user_ids: string[] | null
}

/** The signed-in person, or a ready error response. */
export async function chatCaller(): Promise<ChatCaller | NextResponse> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const { data: profile } = await supabase
    .from("profiles")
    .select("account_id, full_name, account_role")
    .eq("user_id", user.id)
    .maybeSingle()
  if (!profile?.account_id) return NextResponse.json({ error: "No account linked" }, { status: 403 })
  return {
    supabase: supabase as unknown as SupabaseClient,
    userId: user.id,
    accountId: profile.account_id as string,
    fullName: (profile.full_name as string) || "Teammate",
    role: (profile.account_role as string) || "agent",
  }
}

/** A chat in the caller's account that they can see, or null. */
export async function visibleRoom(caller: ChatCaller, roomId: string): Promise<ChatRoom | null> {
  if (!/^[0-9a-f-]{36}$/i.test(roomId)) return null
  const { data: room } = await supabaseAdmin()
    .from("team_rooms")
    .select("id, name, is_direct, is_private, dm_user_ids")
    .eq("id", roomId)
    .eq("account_id", caller.accountId)
    .maybeSingle()
  if (!room) return null
  if (!(await canViewRoom(caller.supabase, roomId))) return null
  return room as ChatRoom
}

let ready110 = false
/** Has migration 110 run? (Remembered once true.) */
export async function phase3Ready(): Promise<boolean> {
  if (ready110) return true
  const db = supabaseAdmin()
  const [a, b] = await Promise.all([
    db.from("team_messages").select("pinned_at, forwarded").limit(0),
    db.from("team_room_prefs").select("room_id").limit(0),
  ])
  if (a.error || b.error) {
    if (!isMissing110(a.error) && !isMissing110(b.error)) console.error("[team-chat] 110 check:", a.error || b.error)
    return false
  }
  ready110 = true
  return true
}
