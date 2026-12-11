"use client";

// Tasks -> My tasks -> "Today" (src/lib/tasks/my-day.ts).
// Every open task assigned to me on one screen: Carried forward (still open
// from earlier days, oldest first), Today, Upcoming, Done today. No searching
// by date. Quick actions on each row: priority, Done, Move date (with reason).

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Check, ChevronDown, ChevronRight, Loader2, RefreshCw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { DueReasonFields, dueReasonProblem, type DueReasonValue } from "@/components/due-reason-fields";
import { useAuth } from "@/hooks/use-auth";
import { formatDateOnlyIST, todayIST } from "@/lib/dates";
import { daysBetween, groupMyDay, lateLabel, matchesSearch, movedDueAt } from "@/lib/tasks/my-day";
import type { ActionItem } from "@/components/tasks/types";
import { PRIORITIES, patchTask, priorityMeta } from "@/components/tasks/task-quick";
import { TimeSpentDialog } from "@/components/tasks/time-spent-dialog";
import { formatMinutes, sumTimeSpent } from "@/lib/tasks/time-spent";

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
  onMove: () => void;
}) {
  const pr = priorityMeta(task.priority);
  const where = [task.contact?.name, task.job?.service_name].filter(Boolean).join(" · ");
  const late = kind === "carried" ? lateLabel(task.target_date, today) : "";
  const waiting = task.status === "review" && !canApprove;

  return (
    <div className="group flex items-center gap-3 rounded-lg border border-border/60 bg-card px-3 py-2.5 hover:border-border">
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

      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <div className="truncate text-sm font-medium text-foreground">{task.title}</div>
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {where && <span className="truncate">{where}</span>}
          {STATUS_BADGE[task.status] && (
            <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
              {STATUS_BADGE[task.status]}
            </Badge>
          )}
        </div>
      </button>

      <div className="shrink-0 text-right text-xs">
        {kind === "carried" && (
          <>
            <div className="font-semibold text-destructive">{late}</div>
            <div className="text-muted-foreground">was due {formatDateOnlyIST(task.target_date)}</div>
          </>
        )}
        {kind === "today" && task.due_at && <div className="text-muted-foreground">by {timeIST(task.due_at)}</div>}
        {kind === "upcoming" && <div className="text-muted-foreground">{dayLabel(task.target_date, today)}</div>}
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
        <Button size="sm" variant="outline" className="h-8 px-2" onClick={onMove} title="Move to another date" aria-label="Move to another date">
          <CalendarClock className="h-4 w-4" />
        </Button>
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
export function MoveDialog({ task, today, onClose, onMoved }: { task: ActionItem | null; today: string; onClose: () => void; onMoved: (t: ActionItem) => void }) {
  const [date, setDate] = useState("");
  const [reason, setReason] = useState<DueReasonValue>({ reason: "", note: "" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (task) {
      setDate(task.target_date < today ? today : task.target_date);
      setReason({ reason: "", note: "" });
    }
  }, [task, today]);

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

// ── The view ────────────────────────────────────────────────────────────────
export function MyDayView({ reloadKey, onOpenTask }: { reloadKey: number; onOpenTask: (t: ActionItem) => void }) {
  const { user, isAdmin, isOwner } = useAuth();
  const [today, setToday] = useState(todayIST);
  const [openTasks, setOpenTasks] = useState<ActionItem[]>([]);
  const [doneToday, setDoneToday] = useState<ActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [moving, setMoving] = useState<ActionItem | null>(null);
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
    } catch (err) {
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
        toast.success(minutes !== null ? `Done (${formatMinutes(minutes)})` : "Done");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't mark it done");
    } finally {
      setSavingDone(false);
    }
  };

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
          onMove={() => setMoving(t)}
        />
      ))}
    </div>
  );

  const nothingOpen = groups.carried.length + groups.today.length === 0;

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden">
      <div className="flex shrink-0 items-center gap-2">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search client or task…" className="h-9 pl-8" />
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading} title="Refresh">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      </div>

      {loading && openTasks.length === 0 ? (
        <div className="py-12 text-center text-muted-foreground">Loading tasks…</div>
      ) : (
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto pb-6 pr-1">
          {groups.carried.length > 0 && (
            <Section title="Carried forward" count={groups.carried.length} tone="danger" hint="still open from earlier days, oldest first">
              {rows(groups.carried, "carried")}
            </Section>
          )}

          <Section title="Today" count={groups.today.length}>
            {groups.today.length ? (
              rows(groups.today, "today")
            ) : (
              <p className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
                {query ? "Nothing due today matches your search." : nothingOpen ? "You're all caught up for today." : "Nothing else due today."}
              </p>
            )}
          </Section>

          <Section title="Upcoming" count={groups.upcoming.length} collapsible defaultOpen={false}>
            {groups.upcoming.length ? rows(groups.upcoming, "upcoming") : <p className="text-sm text-muted-foreground">Nothing scheduled ahead.</p>}
          </Section>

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

      <MoveDialog task={moving} today={today} onClose={() => setMoving(null)} onMoved={replace} />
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
