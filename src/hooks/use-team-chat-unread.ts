"use client";

import { useEffect, useState } from "react";

import { createClient } from "@/lib/supabase/client";

/** Fired by the Team Chat page when a chat is marked read, so the menu badge updates at once. */
export const TEAM_CHAT_READ_EVENT = "team-chat-read";

/**
 * Unread team chat messages for the signed-in person, all chats together
 * (channels and direct). Shown on the Team Chat menu item. Recounted when a
 * message arrives, when a chat is read, when the tab gets focus, and every
 * minute as a safety net.
 */
export function useTeamChatUnread(userId: string | null | undefined): number {
  const [total, setTotal] = useState(0);

  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const recount = async () => {
      const [{ data, error }, prefs] = await Promise.all([
        supabase.rpc("team_chat_unread_counts"),
        // Muted and archived chats don't count (migration 110; none before it).
        supabase.from("team_room_prefs").select("room_id, muted_until, archived_at"),
      ]);
      if (!live || error || !data) return;
      const now = Date.now();
      const quiet = new Set(
        (prefs.error ? [] : (prefs.data as Array<{ room_id: string; muted_until: string | null; archived_at: string | null }>) ?? [])
          .filter((p) => p.archived_at || (p.muted_until && Date.parse(p.muted_until) > now))
          .map((p) => p.room_id),
      );
      setTotal(
        (data as Array<{ room_id?: string; unread: number | string }>).reduce(
          (s, r) => s + (r.room_id && quiet.has(r.room_id) ? 0 : Number(r.unread || 0)),
          0,
        ),
      );
    };
    // Several messages at once: one recount.
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void recount(), 800);
    };

    void recount();
    const channel = supabase
      .channel(`team-chat-unread-${Math.random().toString(36).slice(2, 9)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "team_messages" }, (payload) => {
        if ((payload.new as { sender_id?: string }).sender_id !== userId) soon();
      })
      .subscribe();
    const onRead = () => soon();
    // The Team Chat page fires this after mute / archive changes too.
    const onFocus = () => void recount();
    window.addEventListener(TEAM_CHAT_READ_EVENT, onRead);
    window.addEventListener("focus", onFocus);
    const every = setInterval(() => {
      if (document.visibilityState === "visible") void recount();
    }, 60_000);

    return () => {
      live = false;
      if (timer) clearTimeout(timer);
      clearInterval(every);
      window.removeEventListener(TEAM_CHAT_READ_EVENT, onRead);
      window.removeEventListener("focus", onFocus);
      supabase.removeChannel(channel);
    };
  }, [userId]);

  return total;
}
