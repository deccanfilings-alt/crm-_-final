"use client";

// Top of Team: what needs attention, in one line. Each part opens its list;
// a task in the list opens in the task panel (onOpenTask).
// "49 overdue (32 for over 2 weeks) · 5 waiting for review · 6 belong to people who left"
// Rules: src/lib/tasks/team-health.ts. Hidden when everything is zero.

import { useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";

import { cn } from "@/lib/utils";
import { formatDateOnlyIST } from "@/lib/dates";
import type { SummaryList, TeamSummary } from "@/lib/tasks/team-health";

interface ListItem {
  id: string;
  title: string;
  target_date: string;
  status: string;
  person: string | null;
}
interface Data {
  today: string;
  summary: TeamSummary;
  lists: Record<SummaryList, ListItem[]>;
}

const HEADINGS: Record<SummaryList, string> = {
  overdue: "Overdue (date passed, not waiting for review)",
  overdue_old: "Overdue for more than 2 weeks: still needed? Finish, move or cancel them",
  review: "Waiting for review: the person has finished, a reviewer needs to approve or send back",
  left: "Belong to people who left: give them to someone, or cancel them",
  unassigned: "Nobody is doing these",
};

function daysLate(today: string, date: string): number {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
}

export function TeamHealthBanner({ reloadKey, onOpenTask }: { reloadKey: number; onOpenTask: (id: string) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [open, setOpen] = useState<SummaryList | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/action-items/team-summary", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Data | null) => live && d && setData(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [reloadKey]);

  if (!data) return null;
  const s = data.summary;
  if (!s.overdue && !s.review && !s.left && !s.unassigned) return null;
  // Same counts as Team -> Review, Team -> Today and Tasks -> Everyone (one rule:
  // overdue = open, date passed, not waiting for review).

  const part = (key: SummaryList, text: string, tone: string) => (
    <button
      type="button"
      onClick={() => setOpen((o) => (o === key ? null : key))}
      aria-expanded={open === key}
      className={cn("inline-flex items-center gap-1 rounded px-1 font-medium hover:underline", tone, open === key && "bg-background/70")}
    >
      {text}
      {open === key ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
    </button>
  );

  const list = open ? data.lists[open] : [];
  return (
    <div className="shrink-0 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
        {s.overdue > 0 && part("overdue", `${s.overdue} overdue`, "text-destructive")}
        {s.overdue_old > 0 && <span className="text-muted-foreground">({part("overdue_old", `${s.overdue_old} for over 2 weeks`, "text-destructive/80")})</span>}
        {s.review > 0 && (
          <>
            <span className="text-muted-foreground">·</span>
            {part("review", `${s.review} waiting for review`, "text-amber-700 dark:text-amber-400")}
          </>
        )}
        {s.left > 0 && (
          <>
            <span className="text-muted-foreground">·</span>
            {part("left", `${s.left} belong to people who left`, "text-amber-700 dark:text-amber-400")}
          </>
        )}
        {s.unassigned > 0 && (
          <>
            <span className="text-muted-foreground">·</span>
            {part("unassigned", `${s.unassigned} with nobody on them`, "text-amber-700 dark:text-amber-400")}
          </>
        )}
      </div>

      {open && (
        <div className="mt-2 space-y-1">
          <p className="text-xs text-muted-foreground">{HEADINGS[open]}</p>
          <div className="max-h-64 divide-y overflow-y-auto rounded-md border bg-card">
            {list.map((t) => {
              const late = daysLate(data.today, t.target_date);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onOpenTask(t.id)}
                  className="flex w-full items-center gap-3 px-3 py-1.5 text-left text-xs hover:bg-muted"
                >
                  <span className="min-w-0 flex-1 truncate font-medium">{t.title || "(no title)"}</span>
                  <span className="w-28 shrink-0 truncate text-muted-foreground">{t.person ?? (open === "left" ? "someone who left" : "nobody")}</span>
                  <span className={cn("w-24 shrink-0 text-right", late > 0 ? "text-destructive" : "text-muted-foreground")}>
                    {late > 0 ? `${late} day${late === 1 ? "" : "s"} late` : formatDateOnlyIST(t.target_date)}
                  </span>
                </button>
              );
            })}
            {data.summary[open] > list.length && <p className="px-3 py-1.5 text-xs text-muted-foreground">Showing the first {list.length}.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
