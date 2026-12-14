"use client";

// Tasks -> My tasks (src/lib/tasks/my-day.ts).
// Every open task assigned to me on one screen: Overdue (still open from
// earlier days, oldest first), Today, Next 7 days, Later, Done today. No
// searching by date. Quick add at the top. Quick actions on each row:
// priority, Done (with Undo), Move date (Tomorrow / Next Monday / In a week /
// pick a day, always with the reason). "Board" shows the same tasks in
// status columns. Keys: "/" search, "n" new task.

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Check, ChevronDown, ChevronRight, ListChecks, Loader2, Plus, RefreshCw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { DueReasonFields, dueReasonProblem, type DueReasonValue } from "@/components/due-reason-fields";
import { useAuth } from "@/hooks/use-auth";
import { formatDateOnlyIST, todayIST } from "@/lib/dates";
import { daysBetween, groupMyDay, lateLabel, matchesSearch, moveChoices, movedDueAt } from "@/lib/tasks/my-day";
import type { ActionItem } from "@/components/tasks/types";
import { PRIORITIES, patchTask, priorityMeta } from "@/components/tasks/task-quick";
import { TimeSpentDialog } from "@/components/tasks/time-spent-dialog";
import { TaskBoard } from "@/components/tasks/task-board";
import { formatMinutes, sumTimeSpent } from "@/lib/tasks/time-spent";
import { ListSkeleton, LoadError } from "@/components/tasks/list-skeleton";

const STATUS_BADGE: Record<string, string> = {
  in_progress: "In progress",
  review: "Waiting for review",
};

export function timeIST(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

function dayLabel(date: string, today: string): string {
  const n = daysBetween(today, date);
  if (n === 1) return "Tomorrow";
  const d = new Date(`${date}T00:00:00Z`);
  const opts: Intl.DateTimeFormatOptions = n < 7 ? { weekday: "short", day: "numeric", month: "short" } : { day: "numeric", month: "short" };
  return new Intl.DateTimeFormat("en-IN", { ...opts, timeZone: "UTC" }).format(d);
}

// ── One task row ────────────────────────────────────────────────────────────
function TaskRow({
  task,
  kind,
  today,
  canApprove,
  onOpen,
  onPriority,
  onDone,
  onMove,
}: {
  task: ActionItem;
  kind: "carried" | "today" | "upcoming";
  today: string;
  canApprove: boolean;
  onOpen: () => void;
  onPriority: (p: string) => void;
  onDone: () => void;
  onMove: (date?: string) => void;
}) {
  const pr = priorityMeta(task.priority);
  const subtasks = task.subtasks ?? [];
  const subDone = subtasks.filter((x) => x.completed).length;
  const where = [task.contact?.name, task.job?.service_name].filter(Boolean).join(" · ");
  const late = kind === "carried" ? lateLabel(task.target_date, today) : "";
  const waiting = task.status === "review" && !canApprove;

  return (
    <div className="group flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-border/60 bg-card px-3 py-2.5 hover:border-border sm:flex-nowrap">
      <DropdownMenu>
        <DropdownMenuTrigger
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-muted"
          aria-label={`Priority: ${pr.label}. Change`}
          title={`Priority: ${pr.label} (click to change)`}
        >
          <span className={`h-2.5 w-2.5 rounded-full ${pr.dot}`} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-36">
          {PRIORITIES.map((p) => (
            <DropdownMenuItem key={p.value} onClick={() => p.value !== task.priority && onPriority(p.value)}>
              <span className={`h-2.5 w-2.5 rounded-full ${p.dot}`} />
              {p.label}
              {p.value === task.priority && <Check className="ml-auto h-3.5 w-3.5" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <button type="button" onClick={onOpen} className="min-w-0 flex-1 basis-[55%] text-left sm:basis-auto">
        <div className="truncate text-sm font-medium text-foreground">{task.title}</div>
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {where && <span className="truncate">{where}</span>}
          {subtasks.length > 0 && (
            <span className={`inline-flex items-center gap-1 ${subDone === subtasks.length ? "text-emerald-600" : ""}`} title="Checklist">
              <ListChecks className="h-3 w-3" />
              {subDone}/{subtasks.length}
            </span>
          )}
          {STATUS_BADGE[task.status] && (
            <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
              {STATUS_BADGE[task.status]}
            </Badge>
          )}
        </div>
      </button>

      <div className="ml-9 shrink-0 text-xs sm:ml-0 sm:text-right">
        {kind === "carried" && (
          <>
            <div className="font-semibold text-destructive">{late}</div>
            <div className="text-muted-foreground">was due {formatDateOnlyIST(task.target_date)}</div>
          </>
        )}
        {kind === "today" && task.due_at && <div className="text-muted-foreground">by {timeIST(task.due_at)}</div>}
        {kind === "upcoming" && <div className="text-muted-foreground">{dayLabel(task.target_date, today)}</div>}
        {task.legal_due_date && task.legal_due_date !== task.target_date && (
          <div className={task.legal_due_date <= today ? "font-semibold text-destructive" : "text-amber-600"} title="Legal due date (compliance calendar)">
            legal due {formatDateOnlyIST(task.legal_due_date)}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Button
          size="sm"
          variant="outline"
          className="h-8 px-2"
          onClick={onDone}
          disabled={waiting}
          title={waiting ? "Waiting for the person who gave it to review" : "Mark done"}
          aria-label="Mark done"
        >
          <Check className="h-4 w-4 text-emerald-600" />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button size="sm" variant="outline" className="h-8 px-2" title="Move to another date" aria-label="Move to another date">
                <CalendarClock className="h-4 w-4" />
              </Button>
            }
          />
          <DropdownMenuContent align="end" className="min-w-44">
            {moveChoices(today)
              .filter((c) => c.date !== task.target_date)
              .map((c) => (
                <DropdownMenuItem key={c.label} onClick={() => onMove(c.date)}>
                  {c.label}
                  <span className="ml-auto text-xs text-muted-foreground">{dayLabel(c.date, today)}</span>
                </DropdownMenuItem>
              ))}
            <DropdownMenuItem onClick={() => onMove()}>Pick a date…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

// ── Section ─────────────────────────────────────────────────────────────────
function Section({
  title,
  count,
  tone,
  hint,
  collapsible,
  defaultOpen = true,
  children,
}: {
  title: string;
  count: number;
  tone?: "danger";
  hint?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const shown = !collapsible || open;
  const Head = collapsible ? "button" : "div";
  return (
    <section className="space-y-2">
      <Head
        {...(collapsible ? { type: "button" as const, onClick: () => setOpen((o) => !o) } : {})}
        className="flex w-full items-center gap-2 text-left"
      >
        {collapsible && (open ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />)}
        <h3 className={`text-xs font-semibold uppercase tracking-wider ${tone === "danger" ? "text-destructive" : "text-muted-foreground"}`}>
          {title} ({count})
        </h3>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </Head>
      {shown && children}
    </section>
  );
}

// ── Move date dialog ────────────────────────────────────────────────────────
/** Move a task to another day, with the reason (also used by Team today). */
export function MoveDialog({
  task,
  today,
  initialDate,
  onClose,
  onMoved,
}: {
  task: ActionItem | null;
  today: string;
  /** Start with this day picked (from the quick "move to" choices). */
  initialDate?: string;
  onClose: () => void;
  onMoved: (t: ActionItem) => void;
}) {
  const [date, setDate] = useState("");
  const [reason, setReason] = useState<DueReasonValue>({ reason: "", note: "" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (task) {
      setDate(initialDate ?? (task.target_date < today ? today : task.target_date));
      setReason({ reason: "", note: "" });
    }
  }, [task, today, initialDate]);

  if (!task) return null;
  const changed = !!date && date !== task.target_date;

  const save = async () => {
    if (!changed) return onClose();
    const problem = dueReasonProblem(reason);
    if (problem) return toast.error(problem);
    setSaving(true);
    try {
      const updated = await patchTask(task.id, {
        target_date: date,
        due_at: movedDueAt(task.due_at, date),
        due_reason: reason.reason,
        due_note: reason.note.trim() || null,
      });
      onMoved(updated);
      toast.success(`Moved to ${formatDateOnlyIST(date)}`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't move the task");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move “{task.title}”</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1">
            <Label className="text-xs">New date</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9 w-48" />
          </div>
          {changed && <DueReasonFields from={task.target_date} to={date} value={reason} onChange={setReason} disabled={saving} />}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving || !changed}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Move
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Quick add ───────────────────────────────────────────────────────────────
function QuickAdd({ today, onAdded }: { today: string; onAdded: () => void }) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(today);
  const [saving, setSaving] = useState(false);

  useEffect(() => setDate(today), [today]);

  const add = async () => {
    const text = title.trim();
    if (!text || saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/action-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: text, target_date: date || today, status: "todo" }),
      });
      if (!res.ok) throw new Error("Couldn't add the task");
      setTitle("");
      toast.success(date && date !== today ? `Added for ${formatDateOnlyIST(date)}` : "Added for today");
      onAdded();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't add the task");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex shrink-0 items-center gap-2 rounded-lg border border-dashed bg-card/40 px-2 py-1.5">
      <Plus className="ml-1 h-4 w-4 shrink-0 text-muted-foreground" />
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void add()}
        id="my-tasks-quick-add"
        placeholder="Add a task…"
        title="Type a task and press Enter (shortcut: n)"
        className="h-8 flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0"
        disabled={saving}
        aria-label="New task"
      />
      <Input
        type="date"
        value={date}
        min={today}
        onChange={(e) => setDate(e.target.value)}
        className="h-8 w-36 text-xs"
        aria-label="Due date"
        title="Due date (today unless you change it)"
      />
      <Button size="sm" className="h-8" onClick={() => void add()} disabled={saving || !title.trim()}>
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Add"}
      </Button>
    </div>
  );
}

// ── The view ────────────────────────────────────────────────────────────────
export function MyDayView({
  reloadKey,
  onOpenTask,
  mode = "list",
  toolbar,
}: {
  reloadKey: number;
  onOpenTask: (t: ActionItem) => void;
  /** "board": the same tasks (open + done today) in status columns. */
  mode?: "list" | "board";
  /** Extra buttons shown at the right of the search row. */
  toolbar?: React.ReactNode;
}) {
  const { user, isAdmin, isOwner } = useAuth();
  const [today, setToday] = useState(todayIST);
  const [openTasks, setOpenTasks] = useState<ActionItem[]>([]);
  const [doneToday, setDoneToday] = useState<ActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [moving, setMoving] = useState<{ task: ActionItem; date?: string } | null>(null);
  const [finishing, setFinishing] = useState<ActionItem | null>(null);
  const [savingDone, setSavingDone] = useState(false);

  const load = useCallback(async () => {
    const day = todayIST();
    setToday(day);
    setLoading(true);
    try {
      const [openRes, doneRes] = await Promise.all([
        fetch("/api/action-items?open=true&assignee=me"),
        fetch(`/api/action-items?done_on=${day}`),
      ]);
      if (!openRes.ok) throw new Error("Couldn't load your tasks");
      setOpenTasks(await openRes.json());
      setDoneToday(doneRes.ok ? await doneRes.json() : []);
      setFailed(false);
    } catch (err) {
      setFailed(true);
      toast.error(err instanceof Error ? err.message : "Couldn't load your tasks");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [user, reloadKey, load]);

  const groups = useMemo(() => groupMyDay(openTasks, today, query), [openTasks, today, query]);
  const done = useMemo(() => doneToday.filter((t) => matchesSearch(t, query)), [doneToday, query]);
  const doneTime = useMemo(() => sumTimeSpent(done), [done]);

  const replace = (updated: ActionItem) => {
    // Keep the client/job names the PATCH response doesn't include.
    setOpenTasks((prev) => prev.map((t) => (t.id === updated.id ? { ...t, ...updated, contact: t.contact, job: t.job } : t)));
  };

  const setPriority = async (task: ActionItem, priority: string) => {
    replace({ ...task, priority: priority as ActionItem["priority"] });
    try {
      await patchTask(task.id, { priority });
    } catch (err) {
      replace(task);
      toast.error(err instanceof Error ? err.message : "Couldn't change the priority");
    }
  };

  const markDone = async (task: ActionItem, minutes: number | null) => {
    setSavingDone(true);
    try {
      const updated = await patchTask(task.id, { status: "completed", ...(minutes !== null ? { time_spent_minutes: minutes } : {}) });
      setFinishing(null);
      if (updated.status === "review") {
        replace(updated);
        toast.success("Sent for review");
      } else {
        setOpenTasks((prev) => prev.filter((t) => t.id !== task.id));
        setDoneToday((prev) => [{ ...task, ...updated, contact: task.contact, job: task.job }, ...prev]);
        toast.success(minutes !== null ? `Done (${formatMinutes(minutes)})` : "Done", {
          action: { label: "Undo", onClick: () => void undoDone(task) },
        });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't mark it done");
    } finally {
      setSavingDone(false);
    }
  };

  // Undo "Done": back to how it was (status and time spent).
  const undoDone = async (task: ActionItem) => {
    try {
      const back = await patchTask(task.id, { status: task.status, time_spent_minutes: task.time_spent_minutes ?? null });
      setDoneToday((prev) => prev.filter((t) => t.id !== task.id));
      setOpenTasks((prev) => [{ ...task, ...back, contact: task.contact, job: task.job }, ...prev.filter((t) => t.id !== task.id)]);
      toast.success("Back on your list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't undo");
    }
  };

  // Keys: "/" search, "n" new task (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (document.querySelector("[role=dialog]")) return;
      const id = e.key === "/" ? "my-tasks-search" : e.key === "n" ? "my-tasks-quick-add" : null;
      if (!id) return;
      e.preventDefault();
      document.getElementById(id)?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Board: drag to another column. Done here doesn't ask for the time (enter it in the details).
  const moveStatus = async (taskId: string, status: string) => {
    const task = openTasks.find((t) => t.id === taskId) ?? doneToday.find((t) => t.id === taskId);
    if (!task || task.status === status) return;
    replace({ ...task, status: status as ActionItem["status"] });
    try {
      await patchTask(taskId, { status });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't change the status");
    } finally {
      void load();
    }
  };
  const boardTasks = useMemo(
    () => [...openTasks, ...doneToday].filter((t) => matchesSearch(t, query)),
    [openTasks, doneToday, query],
  );

  const canApprove = (t: ActionItem) => isAdmin || isOwner || t.agent_id === user?.id;

  const rows = (list: ActionItem[], kind: "carried" | "today" | "upcoming") => (
    <div className="space-y-1.5">
      {list.map((t) => (
        <TaskRow
          key={t.id}
          task={t}
          kind={kind}
          today={today}
          canApprove={canApprove(t)}
          onOpen={() => onOpenTask(t)}
          onPriority={(p) => void setPriority(t, p)}
          onDone={() => setFinishing(t)}
          onMove={(date) => setMoving({ task: t, date })}
        />
      ))}
    </div>
  );

  const nothingOpen = groups.carried.length + groups.today.length === 0;
  const ahead = groups.week.length + groups.later.length;

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden">
      <div className="flex shrink-0 items-center gap-2">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input id="my-tasks-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search client or task… ( / )" className="h-9 pl-8" />
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading} title="Refresh" aria-label="Refresh">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
        {toolbar && <div className="ml-auto flex items-center gap-2">{toolbar}</div>}
      </div>

      <QuickAdd today={today} onAdded={() => void load()} />

      {loading && openTasks.length === 0 ? (
        <ListSkeleton label="Loading your tasks" />
      ) : failed && openTasks.length === 0 ? (
        <LoadError what="your tasks" onRetry={() => void load()} />
      ) : mode === "board" ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <TaskBoard tasks={boardTasks} onTaskMoved={(id, st) => void moveStatus(id, st)} onEditTask={onOpenTask} />
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto pb-6 pr-1">
          {groups.carried.length > 0 && (
            <Section title="Overdue" count={groups.carried.length} tone="danger" hint="still open from earlier days, oldest first">
              {rows(groups.carried, "carried")}
            </Section>
          )}

          <Section title="Today" count={groups.today.length}>
            {groups.today.length ? (
              rows(groups.today, "today")
            ) : (
              <p className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
                {query ? "Nothing due today matches your search." : nothingOpen ? "You're all caught up for today. New work? Type it in the box above (or press n)." : "Nothing else due today."}
              </p>
            )}
          </Section>

          <Section title="Next 7 days" count={groups.week.length} collapsible>
            {groups.week.length ? (
              rows(groups.week, "upcoming")
            ) : (
              <p className="text-sm text-muted-foreground">{ahead ? "Nothing in the next 7 days." : "Nothing scheduled ahead."}</p>
            )}
          </Section>

          {groups.later.length > 0 && (
            <Section title="Later" count={groups.later.length} collapsible defaultOpen={false}>
              {rows(groups.later, "upcoming")}
            </Section>
          )}

          <Section title="Done today" count={done.length} collapsible defaultOpen={false} hint={doneTime.withTime ? `${formatMinutes(doneTime.minutes)} logged` : undefined}>
            {done.length ? (
              <div className="space-y-1.5">
                {done.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onOpenTask(t)}
                    className="flex w-full items-center gap-3 rounded-lg border border-border/40 bg-card/50 px-3 py-2 text-left"
                  >
                    <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-muted-foreground line-through">{t.title}</span>
                      {t.contact?.name && <span className="block truncate text-xs text-muted-foreground">{t.contact.name}</span>}
                    </span>
                    <span className="shrink-0 text-right text-xs text-muted-foreground">
                      {typeof t.time_spent_minutes === "number" && <span className="block font-medium text-foreground">{formatMinutes(t.time_spent_minutes)}</span>}
                      {t.completed_at && <span className="block">{timeIST(t.completed_at)}</span>}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Nothing finished yet today.</p>
            )}
          </Section>
        </div>
      )}

      <MoveDialog task={moving?.task ?? null} initialDate={moving?.date} today={today} onClose={() => setMoving(null)} onMoved={replace} />
      <TimeSpentDialog
        key={finishing?.id ?? "none"}
        title={finishing?.title ?? ""}
        open={finishing !== null}
        saving={savingDone}
        onClose={() => setFinishing(null)}
        onSave={(m) => finishing && void markDone(finishing, m)}
      />
    </div>
  );
}
