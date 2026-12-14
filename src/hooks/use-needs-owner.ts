"use client";

import { useEffect, useState } from "react";

/**
 * How much is waiting on "Needs an owner" (/to-assign): website jobs nobody
 * has plus new clients without a Handled by. Shown as a count on the menu item.
 * Recounted when the tab gets focus and every 5 minutes.
 */
export function useNeedsOwner(userId: string | null | undefined): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    const recount = () =>
      fetch("/api/to-assign", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { jobs?: unknown[]; clients?: unknown[] } | null) => {
          if (live && d) setCount((d.jobs?.length ?? 0) + (d.clients?.length ?? 0));
        })
        .catch(() => {});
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
