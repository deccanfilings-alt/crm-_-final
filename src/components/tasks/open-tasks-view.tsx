"use client";

// Tasks -> "All open": every open task across dates (src/lib/tasks/open-list.ts).
// Filter by person, status, due and text (title or client); group by due date,
// person, client or status; sort. The choices live in the address, so a view
// can be bookmarked or sent. Tick tasks to act on many at once: Done, Move
// (one reason for all), Priority, and for Team Leaders / owners also Give to
// and Cancel. Export the shown list as CSV. Team Members see only their own
// tasks (the database allows no more).

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Ban, CalendarClock, Check, ChevronDown, ChevronRight, Download, Flag, Loader2, RefreshCw, Search, UserRoundCog, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DueReasonFields, dueReasonProblem, type DueReasonValue } from "@/components/due-reason-fields";
import { TaskSheet } from "@/components/tasks/task-sheet";
import { PRIORITIES, patchTask, priorityMeta, runInBatches } from "@/components/tasks/task-quick";
import type { ActionItem } from "@/components/tasks/types";
import { useCan } from "@/hooks/use-can";
import { useAuth } from "@/hooks/use-auth";
import { formatDateOnlyIST, todayIST } from "@/lib/dates";
import { movedDueAt } from "@/lib/tasks/my-day";
import { GROUP_LABELS, SORT_LABELS, daysLate, groupTasks, matchesText, sortTasks, tasksToCsv, type GroupBy, type SortBy } from "@/lib/tasks/open-list";
import { cn } from "@/lib/utils";
import { ListSkeleton, LoadError } from "@/components/tasks/list-skeleton";

const SELECT_CLASS = "h-9 rounded-md border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary";
const STATUS_LABEL: Record<string, string> = { todo: "To do", in_progress: "In progress", review: "Review" };

const GROUPS = Object.keys(GROUP_LABELS) as GroupBy[];
const SORTS = Object.keys(SORT_LABELS) as SortBy[];

type Bulk = "move" | "cancel" | null;

export function OpenTasksView() {
  const isLead = useCan("bulk-assign-clients"); // owner or admin: may change anyone's task
  const { user } = useAuth();
  const uid = user?.id ?? "";
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const today = todayIST();

  // Choices kept in the address (?who=&st=&due=&q=&group=&sort=).
  // Tasks -> Everyone: everybody's open tasks by default (who=me narrows to mine).
  const who = sp?.get("who") ?? "";
  const status = sp?.get("st") ?? "";
  const due = sp?.get("due") ?? "";
  const group = (GROUPS.includes(sp?.get("group") as GroupBy) ? sp?.get("group") : "due") as GroupBy;
  const sort = (SORTS.includes(sp?.get("sort") as SortBy) ? sp?.get("sort") : "due") as SortBy;
  const [text, setText] = useState(sp?.get("q") ?? "");

  const setParam = useCallback(
    (key: string, value: string, fallback = "") => {
      const q = new URLSearchParams(sp?.toString() ?? "");
      if (value === fallback) q.delete(key);
      else q.set(key, value);
      router.replace(`${pathname}?${q}`, { scroll: false });
    },
    [sp, router, pathname],
  );

  // Text goes to the address after a short pause.
  useEffect(() => {
    const t = setTimeout(() => {
      if ((sp?.get("q") ?? "") !== text.trim()) setParam("q", text.trim());
    }, 400);
    return () => clearTimeout(t);
  }, [text, sp, setParam]);

  const [members, setMembers] = useState<Array<{ user_id: string; full_name: string }>>([]);
  const [tasks, setTasks] = useState<ActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState<ActionItem | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [closedGroups, setClosedGroups] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [bulk, setBulk] = useState<Bulk>(null);

  useEffect(() => {
    void fetch("/api/account/members", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((d: { members?: Array<{ user_id: string; full_name: string }> }) => setMembers(d.members ?? []))
      .catch(() => setMembers([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ open: "true" });
      if (who) q.set("assignee", who);
      if (status) q.set("status", status);
      if (due) q.set("due", due);
      const r = await fetch(`/api/action-items?${q}`, { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not load tasks");
      setTasks(Array.isArray(d) ? d : []);
      setSelected(new Set());
      setFailed(false);
    } catch (e) {
      setFailed(true);
      toast.error(e instanceof Error ? e.message : "Could not load tasks");
    } finally {
      setLoading(false);
    }
  }, [who, status, due]);

  useEffect(() => {
    void load();
  }, [load]);

  const q = sp?.get("q") ?? "";
  const shown = useMemo(() => sortTasks(tasks.filter((t) => matchesText(t, q)), sort), [tasks, q, sort]);
  const groups = useMemo(() => groupTasks(shown, group, today), [shown, group, today]);
  const picked = useMemo(() => shown.filter((t) => selected.has(t.id)), [shown, selected]);
  const showPerson = who !== "me" && who !== uid;
  // Everyone sees every task; only owners/admins (or the task's own people) change it.
  const canChange = useCallback((t: ActionItem) => isLead || t.assignee_id === uid || t.agent_id === uid, [isLead, uid]);

  const toggle = (ids: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  /** Run one change on every ticked task, then say how it went. */
  const runBulk = async (label: string, body: (t: ActionItem) => Record<string, unknown>) => {
    if (!picked.length) return;
    setBusy(true);
    try {
      const { failed, firstError } = await runInBatches(picked, (t) => patchTask(t.id, body(t)));
      const ok = picked.length - failed;
      if (failed) toast.error(`${label}: ${ok} done, ${failed} couldn't be changed${firstError ? ` (${firstError})` : ""}`);
      else toast.success(`${label}: ${ok} task${ok === 1 ? "" : "s"}`);
    } finally {
      setBusy(false);
      setBulk(null);
      void load();
    }
  };

  const exportCsv = () => {
    const blob = new Blob(["﻿" + tasksToCsv(shown, today)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `open-tasks-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const changeable = shown.filter(canChange);
  const allShownPicked = changeable.length > 0 && changeable.every((t) => selected.has(t.id));

  return (
    <div className="flex h-full w-full flex-col gap-3 overflow-hidden">
      {/* Filters */}
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Task or client…" className="h-9 pl-8" aria-label="Search" />
        </div>
        <select value={who} onChange={(e) => setParam("who", e.target.value)} className={SELECT_CLASS} aria-label="Person">
          <option value="">Everyone</option>
          <option value="me">Only mine</option>
          {members
            .filter((m) => m.user_id !== uid)
            .map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.full_name || "Unnamed"}
              </option>
            ))}
        </select>
        <select value={status} onChange={(e) => setParam("st", e.target.value)} className={SELECT_CLASS} aria-label="Status">
          <option value="">Any open status</option>
          <option value="todo">To do</option>
          <option value="in_progress">In progress</option>
          <option value="review">Review</option>
        </select>
        <select value={due} onChange={(e) => setParam("due", e.target.value)} className={SELECT_CLASS} aria-label="Due">
          <option value="">Any due date</option>
          <option value="overdue">Overdue</option>
          <option value="today">Due today</option>
          <option value="week">Next 7 days</option>
          <option value="later">Later</option>
        </select>
        <select value={group} onChange={(e) => setParam("group", e.target.value, "due")} className={SELECT_CLASS} aria-label="Group by">
          {GROUPS.map((g) => (
            <option key={g} value={g}>
              {g === "none" ? "No groups" : `Group: ${GROUP_LABELS[g]}`}
            </option>
          ))}
        </select>
        <select value={sort} onChange={(e) => setParam("sort", e.target.value, "due")} className={SELECT_CLASS} aria-label="Sort">
          {SORTS.map((s) => (
            <option key={s} value={s}>
              {SORT_LABELS[s]}
            </option>
          ))}
        </select>
        <div className="ml-auto flex items-center gap-1">
          <span className="mr-1 text-sm text-muted-foreground">
            {loading ? "" : `${shown.length} open${tasks.length >= 500 ? " (first 500)" : ""}`}
          </span>
          <Button variant="ghost" size="sm" className="h-9 w-9 p-0" onClick={exportCsv} disabled={!shown.length} title="Download as CSV (Excel)" aria-label="Download as CSV">
            <Download className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="sm" className="h-9 w-9 p-0" onClick={() => void load()} disabled={loading} title="Refresh" aria-label="Refresh">
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {/* Bulk bar */}
      {picked.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
          <strong>{picked.length} ticked</strong>
          <Button size="sm" variant="outline" className="h-8 gap-1" disabled={busy} onClick={() => void runBulk("Marked done", () => ({ status: "completed" }))}>
            <Check className="h-4 w-4 text-emerald-600" /> Done
          </Button>
          <Button size="sm" variant="outline" className="h-8 gap-1" disabled={busy} onClick={() => setBulk("move")}>
            <CalendarClock className="h-4 w-4" /> Move…
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button size="sm" variant="outline" className="h-8 gap-1" disabled={busy}>
                  <Flag className="h-4 w-4" /> Priority
                </Button>
              }
            />
            <DropdownMenuContent className="min-w-36">
              {PRIORITIES.map((p) => (
                <DropdownMenuItem key={p.value} onClick={() => void runBulk(`Priority ${p.label}`, () => ({ priority: p.value }))}>
                  <span className={`h-2.5 w-2.5 rounded-full ${p.dot}`} /> {p.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {isLead && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button size="sm" variant="outline" className="h-8 gap-1" disabled={busy}>
                    <UserRoundCog className="h-4 w-4" /> Give to
                  </Button>
                }
              />
              <DropdownMenuContent className="max-h-72 min-w-44 overflow-y-auto">
                {members.map((m) => (
                  <DropdownMenuItem key={m.user_id} onClick={() => void runBulk(`Given to ${m.full_name || "them"}`, () => ({ assignee_id: m.user_id }))}>
                    {m.full_name || "Unnamed"}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {isLead && (
            <Button size="sm" variant="outline" className="h-8 gap-1 text-destructive" disabled={busy} onClick={() => setBulk("cancel")}>
              <Ban className="h-4 w-4" /> Cancel…
            </Button>
          )}
          {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          <Button size="sm" variant="ghost" className="ml-auto h-8 gap-1" onClick={() => setSelected(new Set())}>
            <X className="h-4 w-4" /> Clear
          </Button>
        </div>
      )}

      {/* List */}
      <div className="min-h-0 flex-1 overflow-auto pb-6 pr-1">
        {loading && !tasks.length ? (
          <ListSkeleton label="Loading open tasks" />
        ) : failed && !tasks.length ? (
          <LoadError what="the open tasks" onRetry={() => void load()} />
        ) : !shown.length ? (
          <div className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
            {tasks.length ? (
              <>
                No open task matches these filters.{" "}
                <button
                  type="button"
                  className="font-medium text-primary hover:underline"
                  onClick={() => {
                    setText("");
                    router.replace(`${pathname}?${new URLSearchParams({ view: "open", ...(who ? { who } : {}) })}`, { scroll: false });
                  }}
                >
                  Clear filters
                </button>
              </>
            ) : (
              "No open tasks here. Nice."
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <label className="flex w-fit cursor-pointer items-center gap-2 px-3 text-xs text-muted-foreground">
              <Checkbox checked={allShownPicked} onCheckedChange={(c) => toggle(changeable.map((t) => t.id), Boolean(c))} aria-label="Tick all shown" />
              Tick all {changeable.length}
            </label>
            {groups.map((g) => {
              const closed = closedGroups.has(g.key);
              const ids = g.tasks.filter(canChange).map((t) => t.id);
              const allPicked = ids.length > 0 && ids.every((id) => selected.has(id));
              return (
                <section key={g.key} className="space-y-1.5">
                  {group !== "none" && (
                    <div className="flex items-center gap-2 px-3">
                      <Checkbox checked={allPicked} onCheckedChange={(c) => toggle(ids, Boolean(c))} aria-label={`Tick all in ${g.label}`} />
                      <button
                        type="button"
                        onClick={() =>
                          setClosedGroups((prev) => {
                            const next = new Set(prev);
                            if (next.has(g.key)) next.delete(g.key);
                            else next.add(g.key);
                            return next;
                          })
                        }
                        className={cn(
                          "flex items-center gap-1 text-xs font-semibold uppercase tracking-wider hover:text-foreground",
                          g.key === "overdue" ? "text-destructive" : "text-muted-foreground",
                        )}
                      >
                        {closed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        {g.label} ({g.tasks.length})
                      </button>
                    </div>
                  )}
                  {!closed &&
                    g.tasks.map((t) => (
                      <OpenRow
                        key={t.id}
                        task={t}
                        today={today}
                        showPerson={showPerson}
                        picked={selected.has(t.id)}
                        pickable={canChange(t)}
                        onPick={(on) => toggle([t.id], on)}
                        onOpen={() => {
                          setActive(t);
                          setSheetOpen(true);
                        }}
                      />
                    ))}
                </section>
              );
            })}
          </div>
        )}
      </div>

      <BulkMoveDialog open={bulk === "move"} count={picked.length} today={today} busy={busy} onClose={() => setBulk(null)} onMove={(date, reason) =>
        void runBulk(`Moved to ${formatDateOnlyIST(date)}`, (t) => ({ target_date: date, due_at: movedDueAt(t.due_at ?? null, date), due_reason: reason.reason, due_note: reason.note.trim() || null }))
      } />
      <BulkCancelDialog open={bulk === "cancel"} count={picked.length} busy={busy} onClose={() => setBulk(null)} onCancel={(why) => void runBulk("Cancelled", () => ({ status: "cancelled", cancel_reason: why }))} />

      <TaskSheet
        task={active}
        open={sheetOpen}
        onOpenChange={(o) => {
          setSheetOpen(o);
          if (!o) void load();
        }}
        onUpdate={(u) => setTasks((prev) => prev.map((t) => (t.id === u.id ? { ...t, ...u } : t)))}
        onDelete={(id) => setTasks((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

function OpenRow({
  task: t,
  today,
  showPerson,
  picked,
  pickable,
  onPick,
  onOpen,
}: {
  task: ActionItem;
  today: string;
  showPerson: boolean;
  picked: boolean;
  /** False for someone else's task when you can't change it: no tick box. */
  pickable: boolean;
  onPick: (on: boolean) => void;
  onOpen: () => void;
}) {
  const pr = priorityMeta(t.priority);
  const late = daysLate(t.target_date, today);
  const where = [t.contact?.name, t.job?.service_name].filter(Boolean).join(" · ");
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border/60 bg-card px-3 py-2 hover:border-border sm:flex-nowrap", picked && "border-primary/50 bg-primary/5")}>
      {pickable ? (
        <Checkbox checked={picked} onCheckedChange={(c) => onPick(Boolean(c))} aria-label={`Tick ${t.title}`} />
      ) : (
        <span className="w-4 shrink-0" aria-hidden />
      )}
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${pr.dot}`} title={`Priority: ${pr.label}`} />
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 basis-[50%] text-left sm:basis-auto">
        <div className="truncate text-sm font-medium">{t.title}</div>
        {where && <div className="truncate text-xs text-muted-foreground">{where}</div>}
      </button>
      {showPerson && <span className="w-32 shrink-0 truncate text-xs text-muted-foreground">{t.assignee?.full_name || "—"}</span>}
      {t.status !== "todo" && (
        <Badge variant="outline" className="h-5 shrink-0 px-1.5 text-[10px]">
          {STATUS_LABEL[t.status] ?? t.status}
        </Badge>
      )}
      <div className="w-28 shrink-0 text-right text-xs">
        <div className={late ? "font-semibold text-destructive" : "text-muted-foreground"}>{t.target_date === today ? "Today" : formatDateOnlyIST(t.target_date)}</div>
        {late > 0 && <div className="text-destructive">{late} day{late === 1 ? "" : "s"} late</div>}
        {t.legal_due_date && t.legal_due_date !== t.target_date && <div className="text-amber-600">legal {formatDateOnlyIST(t.legal_due_date)}</div>}
      </div>
    </div>
  );
}

function BulkMoveDialog({
  open,
  count,
  today,
  busy,
  onClose,
  onMove,
}: {
  open: boolean;
  count: number;
  today: string;
  busy: boolean;
  onClose: () => void;
  onMove: (date: string, reason: DueReasonValue) => void;
}) {
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState<DueReasonValue>({ reason: "", note: "" });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Move {count} task{count === 1 ? "" : "s"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <div className="space-y-1">
            <Label className="text-xs">New date for all of them</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9 w-48" />
          </div>
          <DueReasonFields from="their dates" to={date ? formatDateOnlyIST(date) : null} value={reason} onChange={setReason} disabled={busy} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Back
          </Button>
          <Button
            disabled={busy || !date}
            onClick={() => {
              const problem = dueReasonProblem(reason);
              if (problem) return toast.error(problem);
              onMove(date, reason);
            }}
          >
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Move
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BulkCancelDialog({ open, count, busy, onClose, onCancel }: { open: boolean; count: number; busy: boolean; onClose: () => void; onCancel: (why: string) => void }) {
  const [why, setWhy] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Cancel {count} task{count === 1 ? "" : "s"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-1 py-1">
          <Label className="text-xs">Why? (kept on each task)</Label>
          <Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. client withdrew" autoFocus />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Back
          </Button>
          <Button variant="destructive" disabled={busy || !why.trim()} onClick={() => onCancel(why.trim())}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Cancel them
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
