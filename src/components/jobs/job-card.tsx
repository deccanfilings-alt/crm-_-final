"use client";

import { CalendarDays, CloudAlert, CloudCheck, FileCheck2, RefreshCw, UserRound } from "lucide-react";

import { cn } from "@/lib/utils";
import { isJobOverdue } from "@/lib/jobs/stages";
import { jobSyncState, type SyncState } from "@/lib/jobs/sync-state";
import { clientLabel, orderLabel, type Job } from "@/lib/jobs/types";

/** "Synced ✓ / Syncing… / Sync failed" for website order items. */
export function SyncBadge({ state }: { state: SyncState }) {
  const Icon = state.tone === "ok" ? CloudCheck : state.tone === "error" ? CloudAlert : RefreshCw;
  return (
    <span
      title={state.detail ?? undefined}
      className={cn(
        "inline-flex items-center gap-1",
        state.tone === "ok" && "text-emerald-600 dark:text-emerald-400",
        state.tone === "pending" && "text-muted-foreground",
        state.tone === "error" && "font-medium text-red-600 dark:text-red-400",
      )}
    >
      <Icon className="h-3 w-3" />
      {state.label}
    </span>
  );
}

export function formatDueDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** One job on the board. */
export function JobCard({
  job,
  today,
  onOpen,
}: {
  job: Job;
  today: string;
  onOpen: (job: Job) => void;
}) {
  const overdue = isJobOverdue(job, today);
  const sync = jobSyncState(job);
  return (
    <button
      type="button"
      onClick={() => onOpen(job)}
      className="w-full rounded-lg border border-border bg-card p-3 text-left shadow-xs transition-colors hover:border-primary/40 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <p className="truncate text-sm font-medium text-foreground">{clientLabel(job)}</p>
      <p className="mt-0.5 truncate text-xs text-muted-foreground">{job.service_name}</p>
      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{orderLabel(job)}</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
        <span className="inline-flex min-w-0 items-center gap-1 text-muted-foreground">
          <UserRound className="h-3 w-3 shrink-0" />
          <span className="truncate">{job.assignee?.full_name || "Unassigned"}</span>
        </span>
        {job.due_date && (
          <span
            className={cn(
              "inline-flex items-center gap-1",
              overdue ? "font-semibold text-red-600 dark:text-red-400" : "text-muted-foreground",
            )}
          >
            <CalendarDays className="h-3 w-3" />
            {overdue ? "Overdue · " : ""}
            {formatDueDate(job.due_date)}
          </span>
        )}
        {job.ack_file_path && (
          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
            <FileCheck2 className="h-3 w-3" />
            Ack on file
          </span>
        )}
        {sync && <SyncBadge state={sync} />}
      </div>
    </button>
  );
}
