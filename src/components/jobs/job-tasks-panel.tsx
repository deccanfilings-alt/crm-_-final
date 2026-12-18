"use client";

// The job screen's Tasks section: the job's tasks (open first, done folded
// away) and a quick "Add a task" that links the new task to the job and its
// client. Each task opens in Tasks. src/lib/jobs/job-tasks.ts.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, ListChecks, Loader2, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { todayIST } from "@/lib/dates";
import { TASK_STATUS_LABEL, jobTaskOverdue, type JobTask, type JobTaskList } from "@/lib/jobs/job-tasks";
import type { TeamMember } from "@/lib/jobs/types";

const SELECT_CLASS =
  "h-8 rounded-md border border-border bg-muted px-2 text-xs text-foreground outline-none focus:border-primary disabled:opacity-60";

function shortDate(day: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function TaskRow({ task, today }: { task: JobTask; today: string }) {
  const overdue = jobTaskOverdue(task, today);
  const done = task.status === "completed";
  return (
    <li>
      <Link
        href={`/tasks?task=${task.id}`}
        className="flex items-start justify-between gap-3 rounded-md border border-border px-2.5 py-2 text-xs hover:bg-muted"
      >
        <span className="min-w-0">
          <span className={cn("block truncate text-sm text-foreground", done && "text-muted-foreground line-through")}>
            {task.title}
          </span>
          <span className="block truncate text-muted-foreground">
            {task.assignee_name || "Unassigned"}
            {task.target_date && (
              <>
                {" · "}
                <span className={cn(overdue && "font-medium text-red-600 dark:text-red-400")}>
                  {overdue ? "Overdue, was due " : "Due "}
                  {shortDate(task.target_date)}
                </span>
              </>
            )}
          </span>
        </span>
        <span
          className={cn(
            "shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px]",
            done ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-300" : "border-border text-muted-foreground",
          )}
        >
          {TASK_STATUS_LABEL[task.status] ?? task.status}
        </span>
      </Link>
    </li>
  );
}

interface Props {
  jobId: string;
  /** New tasks go to the job's person unless someone else is picked. */
  jobAssigneeId: string | null;
  members: TeamMember[];
  canEdit: boolean;
}

export function JobTasksPanel({ jobId, jobAssigneeId, members, canEdit }: Props) {
  const [list, setList] = useState<JobTaskList | null>(null);
  const [failed, setFailed] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState<string>(jobAssigneeId ?? "");
  const [day, setDay] = useState(todayIST());
  const [saving, setSaving] = useState(false);
  const today = todayIST();

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/jobs/${jobId}/tasks`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      setList((await res.json()) as JobTaskList);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [jobId]);

  useEffect(() => {
    setList(null);
    setShowDone(false);
    setAdding(false);
    void load();
  }, [load]);

  useEffect(() => setAssignee(jobAssigneeId ?? ""), [jobAssigneeId]);

  const add = async () => {
    const t = title.trim();
    if (!t) return;
    setSaving(true);
    try {
      const res = await fetch("/api/action-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: t, job_id: jobId, assignee_id: assignee || null, target_date: day || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not add the task");
        return;
      }
      toast.success("Task added");
      setTitle("");
      setAdding(false);
      await load();
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-2 px-4" aria-labelledby="job-tasks-heading">
      <div className="flex items-center justify-between gap-2">
        <h3
          id="job-tasks-heading"
          className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
        >
          <ListChecks className="h-3.5 w-3.5" /> Tasks
          {list && (
            <span className="font-normal normal-case tracking-normal">
              · {list.open.length} open
              {list.overdue > 0 && <span className="text-red-600 dark:text-red-400"> · {list.overdue} overdue</span>}
            </span>
          )}
        </h3>
        {canEdit && !adding && (
          <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" /> Add a task
          </Button>
        )}
      </div>

      {adding && (
        <form
          className="space-y-2 rounded-md border border-border p-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <Input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={300}
            placeholder="What needs doing? e.g. Collect the bank statement"
            className="h-8 text-sm"
          />
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Who does it"
              className={SELECT_CLASS}
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
              disabled={saving}
            >
              <option value="">Client&apos;s handler, or me</option>
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.full_name || m.email || "Unnamed"}
                </option>
              ))}
            </select>
            <Input
              aria-label="Due date"
              type="date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
              disabled={saving}
              className="h-8 w-auto text-xs"
            />
            <div className="ml-auto flex gap-1.5">
              <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" disabled={saving} onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" className="h-8 text-xs" disabled={saving || !title.trim()}>
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Add
              </Button>
            </div>
          </div>
        </form>
      )}

      {failed ? (
        <p className="text-xs text-muted-foreground">
          Couldn&apos;t load the tasks.{" "}
          <button type="button" className="underline underline-offset-2" onClick={() => void load()}>
            Try again
          </button>
        </p>
      ) : !list ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : (
        <>
          {list.open.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {list.done.length > 0 ? "No open tasks: everything on this job is done." : "No tasks on this job yet."}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {list.open.map((t) => (
                <TaskRow key={t.id} task={t} today={today} />
              ))}
            </ul>
          )}
          {list.done.length > 0 && (
            <div className="space-y-1.5">
              <button
                type="button"
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setShowDone((v) => !v)}
                aria-expanded={showDone}
              >
                {showDone ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                Done ({list.done.length})
              </button>
              {showDone && (
                <ul className="space-y-1.5">
                  {list.done.map((t) => (
                    <TaskRow key={t.id} task={t} today={today} />
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
