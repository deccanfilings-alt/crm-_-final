"use client";

// Tasks -> Team -> Today: a one-line reminder of what's waiting for a person
// (website jobs nobody has, new clients without a Handled by). The work
// itself stays on the Needs an owner page (/to-assign), which every member can use.

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Inbox } from "lucide-react";

export function ToAssignSummary({ reloadKey }: { reloadKey: number }) {
  const [counts, setCounts] = useState<{ jobs: number; clients: number } | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/to-assign", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { jobs?: unknown[]; clients?: unknown[] } | null) => {
        if (live && d) setCounts({ jobs: d.jobs?.length ?? 0, clients: d.clients?.length ?? 0 });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [reloadKey]);

  if (!counts || counts.jobs + counts.clients === 0) return null;
  const parts = [
    counts.jobs ? `${counts.jobs} website job${counts.jobs === 1 ? "" : "s"}` : "",
    counts.clients ? `${counts.clients} new client${counts.clients === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return (
    <Link
      href="/to-assign"
      className="flex shrink-0 items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm hover:bg-amber-500/15"
    >
      <Inbox className="h-4 w-4 shrink-0 text-amber-600" />
      <span>
        <strong>Waiting for a person:</strong> {parts.join(" and ")}
      </span>
      <span className="ml-auto flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
        Assign them <ArrowRight className="h-3.5 w-3.5" />
      </span>
    </Link>
  );
}
