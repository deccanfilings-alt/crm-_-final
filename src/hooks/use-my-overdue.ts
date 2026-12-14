"use client";

import { useEffect, useState } from "react";

import { createClient } from "@/lib/supabase/client";
import { todayIST } from "@/lib/dates";

/**
 * How many of my own tasks are overdue: open, date passed, not waiting for
 * review (src/lib/tasks/team-health.ts). Shown in red on Tasks in the menu.
 * Recounted when the tab gets focus and every 5 minutes.
 */
export function useMyOverdue(userId: string | null | undefined): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();
    let live = true;
    const recount = async () => {
      const { count: n, error } = await supabase
        .from("action_items")
        .select("id", { count: "exact", head: true })
        .eq("assignee_id", userId)
        .not("status", "in", "(completed,cancelled,review)")
        .lt("target_date", todayIST());
      if (live && !error) setCount(n ?? 0);
    };
    void recount();
    const onFocus = () => void recount();
    window.addEventListener("focus", onFocus);
    const every = setInterval(() => {
      if (document.visibilityState === "visible") void recount();
    }, 5 * 60_000);
    return () => {
      live = false;
      clearInterval(every);
      window.removeEventListener("focus", onFocus);
    };
  }, [userId]);

  return count;
}
