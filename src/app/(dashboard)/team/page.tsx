"use client";

// Team (its own menu item since 14 Dec 2026; was Tasks -> Team).
// Today and Workload for everyone; Plans and Review for owners and admins.
// docs/work-assignment.md.

import { TeamTasksView } from "@/components/tasks/team-tasks-view";
import { PAGE_HINTS } from "@/lib/nav/page-hints";

export default function TeamPage() {
  return (
    <div className="flex h-full w-full flex-col gap-3 overflow-hidden">
      <p className="shrink-0 text-sm text-muted-foreground">{PAGE_HINTS["/team"]}</p>
      <div className="min-h-0 flex-1 overflow-hidden">
        <TeamTasksView />
      </div>
    </div>
  );
}
