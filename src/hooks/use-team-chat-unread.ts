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
      const { data, error } = await supabase.rpc("team_chat_unread_counts");
      if (!live || error || !data) return;
      setTotal((data as Array<{ unread: number | string }>).reduce((s, r) => s + Number(r.unread || 0), 0));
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
