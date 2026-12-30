"use client";

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { playNotificationChime } from "@/lib/sound/notification-sound";
import { toast } from "sonner";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { DEFAULT_PREFERENCES, shouldPopUp, type AlertPreferences } from "@/lib/notifications/preferences";
import { ensurePushSubscription } from "@/lib/notifications/push-client";

export interface NotificationItem {
  id: string;
  account_id: string;
  user_id: string;
  type:
    | "task_assigned"
    | "team_mention"
    | "team_message"
    | "conversation_assigned"
    | "client_message"
    | "system"
    | (string & {});
  title: string;
  body: string;
  link?: string | null;
  read: boolean;
  metadata?: Record<string, any>;
  created_at: string;
}

interface GlobalNotificationContextType {
  notifications: NotificationItem[];
  unreadCount: number;
  loading: boolean;
  desktopPermission: NotificationPermission | "unsupported";
  requestDesktopPermission: () => Promise<boolean>;
  /** This browser gets alerts while the CRM is closed (web push). */
  pushActive: boolean;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  /** Alert settings (docs/notifications.md). */
  preferences: AlertPreferences;
  /** False until migration 103 is run (settings can't be saved yet). */
  preferencesReady: boolean;
  savePreferences: (next: AlertPreferences) => Promise<boolean>;
  /** Opening a chat clears its client-message alert. */
  markConversationRead: (conversationId: string) => void;
}

const GlobalNotificationContext = createContext<GlobalNotificationContextType>({
  notifications: [],
  unreadCount: 0,
  loading: false,
  desktopPermission: "default",
  requestDesktopPermission: async () => false,
  pushActive: false,
  markAsRead: async () => {},
  markAllAsRead: async () => {},
  refreshNotifications: async () => {},
  preferences: DEFAULT_PREFERENCES,
  preferencesReady: false,
  savePreferences: async () => false,
  markConversationRead: () => {},
});

/** The chat on screen right now (Inbox, tab visible), if any. */
function chatOnScreen(): string | null {
  if (typeof window === "undefined" || document.visibilityState !== "visible") return null;
  if (!window.location.pathname.startsWith("/inbox")) return null;
  return new URLSearchParams(window.location.search).get("c");
}

/** On the Team Chat page (tab visible): the room open there, or "" if none. Null when not on it. */
function teamChatOnScreen(): string | null {
  if (typeof window === "undefined" || document.visibilityState !== "visible") return null;
  if (!window.location.pathname.startsWith("/team-chat")) return null;
  return new URLSearchParams(window.location.search).get("room") ?? "";
}

export function GlobalNotificationProvider({ children }: { children: React.ReactNode }) {
  const { user, profile } = useAuth();
  const router = useRouter();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [desktopPermission, setDesktopPermission] = useState<NotificationPermission | "unsupported">("default");
  
  const [preferences, setPreferences] = useState<AlertPreferences>(DEFAULT_PREFERENCES);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const prefsRef = useRef<AlertPreferences>(DEFAULT_PREFERENCES);
  // Last chime per chat, so a burst of client messages chimes once.
  const lastChimeRef = useRef<Map<string, number>>(new Map());
  const assignedAgentsRef = useRef<Map<string, string | null>>(new Map());
  /** Chats with a saved "assigned to you" alert just now (id -> when). */
  const assignAlertedRef = useRef<Map<string, number>>(new Map());
  const channelsRef = useRef<RealtimeChannel[]>([]);
  const [pushActive, setPushActive] = useState(false);
  // With push on, the service worker shows the desktop notice, not this tab.
  const pushActiveRef = useRef(false);

  // Alerts with the CRM closed: once notifications are allowed, (re)subscribe
  // this browser for whoever is signed in.
  useEffect(() => {
    if (!user || desktopPermission !== "granted") return;
    let live = true;
    ensurePushSubscription().then((ok) => {
      if (!live) return;
      pushActiveRef.current = ok;
      setPushActive(ok);
    });
    return () => {
      live = false;
    };
  }, [user, desktopPermission]);

  // Check desktop notification permission on client mount
  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setDesktopPermission(Notification.permission);
    } else {
      setDesktopPermission("unsupported");
    }
  }, []);

  const requestDesktopPermission = useCallback(async (): Promise<boolean> => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      toast.error("Desktop notifications are not supported in this browser");
      return false;
    }

    try {
      const permission = await Notification.requestPermission();
      setDesktopPermission(permission);
      if (permission === "granted") {
        toast.success("Desktop alerts enabled successfully");
        return true;
      } else {
        toast.info("Desktop alerts permission was not granted");
        return false;
      }
    } catch {
      return false;
    }
  }, []);

  // Fetch initial notifications history
  const refreshNotifications = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await fetch("/api/notifications");
      if (res.ok) {
        const data = await res.json();
        setNotifications(data.notifications || []);
      }
    } catch (err) {
      console.error("[useGlobalNotifications] Failed to load notifications:", err);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    refreshNotifications();
  }, [refreshNotifications]);

  // Alert settings.
  useEffect(() => {
    if (!user) return;
    let live = true;
    fetch("/api/notifications/preferences", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!live || !d?.preferences) return;
        prefsRef.current = d.preferences;
        setPreferences(d.preferences);
        setPreferencesReady(d.ready !== false);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [user]);

  const savePreferences = useCallback(async (next: AlertPreferences): Promise<boolean> => {
    const res = await fetch("/api/notifications/preferences", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(d.error || "Could not save your alert settings");
      return false;
    }
    prefsRef.current = d.preferences;
    setPreferences(d.preferences);
    setPreferencesReady(true);
    toast.success("Alert settings saved");
    return true;
  }, []);

  const markConversationRead = useCallback((conversationId: string) => {
    setNotifications((prev) =>
      prev.map((n) =>
        n.type === "client_message" && !n.read && n.metadata?.conversation_id === conversationId
          ? { ...n, read: true }
          : n,
      ),
    );
    // Always ask the server: the alert may be older than the 30 shown.
    fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversation_id: conversationId }),
    }).catch(() => undefined);
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const markAsRead = useCallback(async (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
    try {
      await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
    } catch (err) {
      console.error("[useGlobalNotifications] markAsRead error:", err);
    }
  }, []);

  const markAllAsRead = useCallback(async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    try {
      await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
    } catch (err) {
      console.error("[useGlobalNotifications] markAllAsRead error:", err);
    }
  }, []);

  // Show rich notification (Sound + Sonner Toast + Browser Notification)
  const dispatchAlert = useCallback(
    ({
      title,
      body,
      link,
      type,
      chatId,
    }: {
      title: string;
      body: string;
      link?: string;
      type: NotificationItem["type"];
      chatId?: string;
    }) => {
      const prefs = prefsRef.current;
      // Switched off, or quiet hours: the bell still has it, no pop-up.
      if (!shouldPopUp(prefs, type)) return;

      // 1. Play audio chime (once per chat per 20 s for client messages)
      const now = Date.now();
      const quietChat = !!chatId && now - (lastChimeRef.current.get(chatId) ?? 0) < 20_000;
      if (chatId) lastChimeRef.current.set(chatId, now);
      if (prefs.sound && !quietChat) playNotificationChime();

      // 2. Display interactive Sonner toast
      toast(title, {
        description: body,
        duration: 6000,
        action: link
          ? {
              label: "Open",
              onClick: () => router.push(link),
            }
          : undefined,
      });

      // 3. Dispatch native browser notification if granted (unless push
      //    is on: then the service worker shows it, so it isn't doubled)
      if (
        !pushActiveRef.current &&
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          const nativeNotice = new Notification(title, {
            body,
            icon: "/favicon.ico",
            // One desktop notice per chat: a new message replaces the old one.
            ...(chatId ? { tag: `chat-${chatId}` } : {}),
            silent: !prefs.sound,
          });
          if (link) {
            nativeNotice.onclick = () => {
              window.focus();
              router.push(link);
            };
          }
        } catch (e) {
          console.debug("[useGlobalNotifications] Native notification failed:", e);
        }
      }
    },
    [router]
  );

  // Setup Realtime Subscriptions
  useEffect(() => {
    if (!user || !profile?.account_id) return;

    const supabase = createClient();
    const accountId = profile.account_id;

    // 1. Persistent Notifications table stream
    const notificationsChannel = supabase
      .channel(`realtime:notifications:${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => handleIncoming(payload.new as NotificationItem)
      )
      // A client-message alert is updated as more messages arrive.
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const item = payload.new as NotificationItem;
          if (item.read) {
            setNotifications((prev) => prev.map((n) => (n.id === item.id ? item : n)));
            return;
          }
          handleIncoming(item);
        }
      )
      .subscribe();

    function handleIncoming(item: NotificationItem) {
      // A call rings with its own card (src/components/calls); the bell keeps it.
      if (item.type === "team_call") {
        setNotifications((prev) => [item, ...prev.filter((n) => n.id !== item.id)]);
        return;
      }
      // A saved "chat assigned" alert: the quick pop-up below stays quiet for that chat.
      if (item.type === "conversation_assigned") {
        const convId = item.metadata?.conversation_id as string | undefined;
        if (convId) assignAlertedRef.current.set(convId, Date.now());
      }
      const roomId =
        item.type === "team_message" || item.type === "team_mention"
          ? (item.metadata?.room_id as string | undefined)
          : undefined;
      if (roomId) {
        const open = teamChatOnScreen();
        if (open !== null) {
          // The Team Chat page shows the counts and chimes itself: no pop-up here.
          if (open === roomId) {
            // Looking at that chat: it's read (the alert can land just after the page marked it).
            setNotifications((prev) => [{ ...item, read: true }, ...prev.filter((n) => n.id !== item.id)]);
            fetch(`/api/team-chat/rooms/${roomId}/read`, { method: "POST" }).catch(() => undefined);
          } else {
            setNotifications((prev) => [item, ...prev.filter((n) => n.id !== item.id)]);
          }
          return;
        }
      }
      const chatId =
        item.type === "client_message" ? (item.metadata?.conversation_id as string | undefined) : roomId;
      // Already looking at that chat: no alert, and it's read.
      if (chatId && chatOnScreen() === chatId) {
        setNotifications((prev) => [{ ...item, read: true }, ...prev.filter((n) => n.id !== item.id)]);
        markConversationRead(chatId);
        return;
      }
      setNotifications((prev) => [item, ...prev.filter((n) => n.id !== item.id)]);
      dispatchAlert({
        title: item.title,
        body: item.body,
        link: item.link || undefined,
        type: item.type,
        chatId,
      });
    }

    // Realtime tasks alerts are delivered via persistent notification table to prevent duplicate pop-ups

    // Seed assigned agents map so we don't alert on existing assignments or subsequent updates
    supabase
      .from("conversations")
      .select("id, assigned_agent_id")
      .eq("account_id", accountId)
      .eq("assigned_agent_id", user.id)
      .then(({ data }) => {
        if (data) {
          data.forEach((c) => {
            assignedAgentsRef.current.set(c.id, c.assigned_agent_id);
          });
        }
      });

    // 4. Realtime Conversation Assignments stream
    const conversationsChannel = supabase
      .channel(`realtime:convs:${accountId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "conversations",
          filter: `account_id=eq.${accountId}`,
        },
        (payload) => {
          const newConv = payload.new as any;
          if (!newConv || !newConv.id) return;

          const prevAssigned = assignedAgentsRef.current.get(newConv.id);
          const newAssigned = newConv.assigned_agent_id ?? null;
          assignedAgentsRef.current.set(newConv.id, newAssigned);

          if (
            newAssigned === user.id &&
            prevAssigned !== user.id
          ) {
            // Assigning from the Inbox also saves an alert (bell + push) that
            // pops up by itself. Wait for it; pop up here only if none came
            // (e.g. an automation assigned the chat).
            const convId = newConv.id as string;
            const seenAt = Date.now();
            setTimeout(() => {
              if ((assignAlertedRef.current.get(convId) ?? 0) >= seenAt - 5000) return;
              if (assignedAgentsRef.current.get(convId) !== user.id) return;
              dispatchAlert({
                title: "💬 New Chat Assigned",
                body: "A customer conversation was assigned to you.",
                link: `/inbox?c=${convId}`,
                type: "conversation_assigned",
              });
            }, 4000);
          }
        }
      )
      .subscribe();

    channelsRef.current = [notificationsChannel, conversationsChannel];

    return () => {
      channelsRef.current.forEach((ch) => supabase.removeChannel(ch));
      channelsRef.current = [];
    };
  }, [user, profile?.account_id, dispatchAlert, markConversationRead]);

  return (
    <GlobalNotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        loading,
        desktopPermission,
        requestDesktopPermission,
        pushActive,
        markAsRead,
        markAllAsRead,
        refreshNotifications,
        preferences,
        preferencesReady,
        savePreferences,
        markConversationRead,
      }}
    >
      {children}
    </GlobalNotificationContext.Provider>
  );
}

export function useGlobalNotifications() {
  return useContext(GlobalNotificationContext);
}
