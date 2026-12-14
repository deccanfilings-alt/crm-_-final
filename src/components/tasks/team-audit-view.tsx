"use client";

// Tasks -> Team -> Audit (src/lib/tasks/audit.ts). Team Leaders and owners
// check the team's tasks in one place: who is behind, fix priority, reassign,
// and tick each task "Audited" (migration 099). Many rows can be changed at once.

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Check, CheckCheck, Loader2, RefreshCw, Search, ShieldCheck, Users, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PRIORITIES, patchTask, priorityMeta, runInBatches } from "@/components/tasks/task-quick";
import { timeIST } from "@/components/tasks/my-day-view";
import type { ActionItem } from "@/components/tasks/types";
import { formatDateOnlyIST, todayIST } from "@/lib/dates";
import { lateLabel } from "@/lib/tasks/my-day";
import { formatMinutes } from "@/lib/tasks/time-spent";
import { auditRange, filterAuditRows, finishedLate, groupByClient, summarizeTeam, type RangePreset } from "@/lib/tasks/audit";

const SELECT_CLASS = "h-9 rounded-md border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary";

const RANGES: Array<{ value: RangePreset; label: string }> = [
  { value: "this_week", label: "This week" },
  { value: "last_week", label: "Last week" },
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
];

const STATUS_LABEL: Record<string, string> = { todo: "To do", in_progress: "In progress", review: "In review", completed: "Done" };

type Member = { user_id: string; full_name: string };

export function TeamAuditView({ onOpenTask, reloadKey }: { onOpenTask: (t: ActionItem) => void; reloadKey: number }) {
  const today = todayIST();
  const [preset, setPreset] = useState<RangePreset>("this_week");
  const [view, setView] = useState<"open" | "done">("open");
  const [groupBy, setGroupBy] = useState<"none" | "client">("none");
  const [person, setPerson] = useState("");
  const [audited, setAudited] = useState<"all" | "yes" | "no">("no");
  const [priority, setPriority] = useState("");
  const [query, setQuery] = useState("");

  const [open, setOpen] = useState<ActionItem[]>([]);
  const [done, setDone] = useState<ActionItem[]>([]);
  const [canAudit, setCanAudit] = useState(true);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState<Member[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const range = useMemo(() => auditRange(preset, today), [preset, today]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/action-items/audit?from=${range.from}&to=${range.to}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't load the team's tasks");
      setOpen(data.open ?? []);
      setDone(data.done ?? []);
      setCanAudit(data.audited !== false);
      setTruncated(Boolean(data.truncated));
      setSelected(new Set());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't load the team's tasks");
    } finally {
      setLoading(false);
    }
  }, [range.from, range.to]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  useEffect(() => {
    void fetch("/api/account/members", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((d: { members?: Member[] }) => setMembers(d.members ?? []))
      .catch(() => setMembers([]));
  }, []);

  const summary = useMemo(() => summarizeTeam(open, done, today), [open, done, today]);
  const rows = useMemo(
    () => filterAuditRows(view === "open" ? open : done, { person, audited: canAudit ? audited : "all", priority, query }),
    [view, open, done, person, audited, priority, query, canAudit],
  );
  const groups = useMemo(() => (groupBy === "client" ? groupByClient(rows) : [{ client: "", rows }]), [groupBy, rows]);

  // Merge a saved task back into whichever list holds it (keeping names the PATCH doesn't return).
  const merge = (updated: Partial<ActionItem> & { id: string }) => {
    const fix = (list: ActionItem[]) =>
      list.map((t) => (t.id === updated.id ? { ...t, ...updated, contact: t.contact, job: t.job, assignee: updated.assignee ?? t.assignee, auditor: updated.auditor ?? t.auditor } : t));
    setOpen(fix);
    setDone(fix);
  };

  const memberName = (id: string) => members.find((m) => m.user_id === id)?.full_name ?? null;

  const apply = async (ids: string[], body: Record<string, unknown>, local: (t: ActionItem) => Partial<ActionItem>, doneMsg: string) => {
    if (!ids.length) return;
    setBusy(true);
    const all = [...open, ...done];
    const { failed, firstError } = await runInBatches(ids, async (id) => {
      await patchTask(id, body);
      const t = all.find((x) => x.id === id);
      if (t) merge({ id, ...local(t) });
    });
    setBusy(false);
    if (failed) toast.error(`${failed} of ${ids.length} not changed: ${firstError}`);
    else toast.success(doneMsg);
    setSelected(new Set());
  };

  const setAuditedFor = (ids: string[], value: boolean) =>
    apply(
      ids,
      { audited: value },
      () => ({ audited_at: value ? new Date().toISOString() : null, auditor: value ? { full_name: "You" } : null }),
      value ? (ids.length === 1 ? "Marked as audited" : `${ids.length} tasks marked as audited`) : "Audited tick removed",
    );

  const setPriorityFor = (ids: string[], p: string) =>
    apply(ids, { priority: p }, () => ({ priority: p as ActionItem["priority"] }), `Priority set to ${priorityMeta(p).label}`);

  const reassign = (ids: string[], userId: string) =>
    apply(
      ids,
      { assignee_id: userId },
      () => ({ assignee_id: userId, assignee: { full_name: memberName(userId) ?? "", avatar_url: null } }),
      `Reassigned to ${memberName(userId) ?? "them"}`,
    );

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allShownSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const selectAllShown = () => setSelected(allShownSelected ? new Set() : new Set(rows.map((r) => r.id)));
  const selectedIds = [...selected];

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden">
      {/* Controls */}
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-border p-0.5">
          {(["open", "done"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => {
                setView(v);
                setSelected(new Set());
              }}
              className={`rounded px-3 py-1.5 text-sm ${view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              {v === "open" ? `Open now (${open.length})` : `Done (${done.length})`}
            </button>
          ))}
        </div>
        <select value={preset} onChange={(e) => setPreset(e.target.value as RangePreset)} className={SELECT_CLASS} aria-label="Date range for done tasks" title="Range for done tasks and the counts below">
          {RANGES.map((r) => (
            <option key={r.value} value={r.value}>
              Done: {r.label}
            </option>
          ))}
        </select>
        <select value={person} onChange={(e) => setPerson(e.target.value)} className={SELECT_CLASS} aria-label="Person">
          <option value="">Everyone</option>
          {summary.map((p) => (
            <option key={p.userId} value={p.userId}>
              {p.name}
            </option>
          ))}
        </select>
        {canAudit && (
          <select value={audited} onChange={(e) => setAudited(e.target.value as typeof audited)} className={SELECT_CLASS} aria-label="Audited">
            <option value="no">Not audited yet</option>
            <option value="yes">Audited</option>
            <option value="all">Audited or not</option>
          </select>
        )}
        <select value={priority} onChange={(e) => setPriority(e.target.value)} className={SELECT_CLASS} aria-label="Priority">
          <option value="">Any priority</option>
          {PRIORITIES.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
        <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)} className={SELECT_CLASS} aria-label="Group">
          <option value="none">One list</option>
          <option value="client">Group by client</option>
        </select>
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search client, task or person…" className="h-9 pl-8" />
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading} title="Refresh" aria-label="Refresh">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      </div>

      {!canAudit && (
        <div className="shrink-0 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
          The Audited tick isn&apos;t switched on yet (database update 099 pending). Everything else here works.
        </div>
      )}
      {truncated && (
        <div className="shrink-0 text-xs text-muted-foreground">Showing the first 1,000 tasks. Pick a person or a shorter range to see the rest.</div>
      )}

      {/* People */}
      <div className="flex shrink-0 gap-2 overflow-x-auto pb-1">
        {summary.map((p) => {
          const active = person === p.userId;
          return (
            <button
              key={p.userId}
              type="button"
              onClick={() => setPerson(active ? "" : p.userId)}
              className={`min-w-44 rounded-lg border px-3 py-2 text-left text-xs ${active ? "border-primary bg-primary/10" : p.needsAttention ? "border-destructive/40 bg-destructive/5" : "border-border bg-card"}`}
            >
              <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                {p.needsAttention && <AlertTriangle className="h-3.5 w-3.5 text-destructive" />}
                <span className="truncate">{p.name}</span>
              </div>
              <div className="mt-0.5 text-muted-foreground">
                {p.done} done{p.doneLate ? <span className="text-destructive"> · {p.doneLate} late</span> : null}
                {p.carried ? <span className="text-destructive"> · {p.carried} carried</span> : null} · {p.open} open
              </div>
              {p.done > 0 && (
                <div className="text-muted-foreground">
                  {p.minutes ? `${formatMinutes(p.minutes)} logged` : "No time logged"}
                  {p.minutes > 0 && p.noTime > 0 ? ` · ${p.noTime} without time` : ""}
                </div>
              )}
              {canAudit && <div className="text-muted-foreground">{p.unaudited} not audited</div>}
            </button>
          );
        })}
        {!loading && summary.length === 0 && <p className="text-sm text-muted-foreground">No tasks for the team in this range.</p>}
      </div>

      {/* Bulk bar */}
      {selectedIds.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
          <span className="font-medium">{selectedIds.length} selected</span>
          <DropdownMenu>
            <DropdownMenuTrigger className="inline-flex h-8 items-center rounded-md border border-border bg-background px-2.5 text-sm" disabled={busy}>
              Set priority
            </DropdownMenuTrigger>
            <DropdownMenuContent className="min-w-36">
              {PRIORITIES.map((p) => (
                <DropdownMenuItem key={p.value} onClick={() => void setPriorityFor(selectedIds, p.value)}>
                  <span className={`h-2.5 w-2.5 rounded-full ${p.dot}`} />
                  {p.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {view === "open" && (
            <DropdownMenu>
              <DropdownMenuTrigger className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-sm" disabled={busy}>
                <Users className="h-3.5 w-3.5" /> Reassign
              </DropdownMenuTrigger>
              <DropdownMenuContent className="max-h-72 min-w-44 overflow-y-auto">
                {members.map((m) => (
                  <DropdownMenuItem key={m.user_id} onClick={() => void reassign(selectedIds, m.user_id)}>
                    {m.full_name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {canAudit && (
            <>
              <Button size="sm" className="h-8" onClick={() => void setAuditedFor(selectedIds, true)} disabled={busy}>
                <CheckCheck className="mr-1.5 h-4 w-4" /> Mark audited
              </Button>
              <Button size="sm" variant="outline" className="h-8" onClick={() => void setAuditedFor(selectedIds, false)} disabled={busy}>
                Remove tick
              </Button>
            </>
          )}
          {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          <Button size="sm" variant="ghost" className="ml-auto h-8" onClick={() => setSelected(new Set())} disabled={busy}>
            <X className="mr-1 h-4 w-4" /> Clear
          </Button>
        </div>
      )}

      {/* Rows */}
      {loading && open.length + done.length === 0 ? (
        <div className="py-12 text-center text-muted-foreground">Loading the team&apos;s tasks…</div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto pb-6 pr-1">
          <div className="mb-2 flex items-center gap-2 px-1 text-xs text-muted-foreground">
            <Checkbox checked={allShownSelected} onCheckedChange={selectAllShown} aria-label="Select all shown" />
            <span>
              {rows.length} {view === "open" ? "open" : "done"} task{rows.length === 1 ? "" : "s"}
              {view === "done" && ` · ${formatDateOnlyIST(range.from)} – ${formatDateOnlyIST(range.to)}`}
            </span>
          </div>
          {rows.length === 0 ? (
            <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
              {audited === "no" && canAudit ? "Nothing left to audit here." : "No tasks match."}
            </p>
          ) : (
            <div className="space-y-5">
              {groups.map((g) => (
                <div key={g.client || "all"} className="space-y-1.5">
                  {groupBy === "client" && (
                    <h3 className="px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {g.client} ({g.rows.length})
                    </h3>
                  )}
                  {g.rows.map((t) => (
                    <AuditRow
                      key={t.id}
                      task={t}
                      today={today}
                      selected={selected.has(t.id)}
                      canAudit={canAudit}
                      busy={busy}
                      members={members}
                      onToggle={() => toggle(t.id)}
                      onOpen={() => onOpenTask(t)}
                      onPriority={(p) => void setPriorityFor([t.id], p)}
                      onReassign={(u) => void reassign([t.id], u)}
                      onAudit={(v) => void setAuditedFor([t.id], v)}
                    />
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AuditRow({
  task,
  today,
  selected,
  canAudit,
  busy,
  members,
  onToggle,
  onOpen,
  onPriority,
  onReassign,
  onAudit,
}: {
  task: ActionItem;
  today: string;
  selected: boolean;
  canAudit: boolean;
  busy: boolean;
  members: Member[];
  onToggle: () => void;
  onOpen: () => void;
  onPriority: (p: string) => void;
  onReassign: (userId: string) => void;
  onAudit: (v: boolean) => void;
}) {
  const pr = priorityMeta(task.priority);
  const where = [task.contact?.name, task.job?.service_name].filter(Boolean).join(" · ");
  const isDone = task.status === "completed";
  const late = isDone ? finishedLate({ completed_at: task.completed_at, target_date: task.target_date }) : false;
  const carried = !isDone ? lateLabel(task.target_date, today) : "";

  return (
    <div className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${selected ? "border-primary/50 bg-primary/5" : "border-border/60 bg-card"}`}>
      <Checkbox checked={selected} onCheckedChange={onToggle} aria-label="Select task" />

      <DropdownMenu>
        <DropdownMenuTrigger className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-muted" aria-label={`Priority: ${pr.label}. Change`} title={`Priority: ${pr.label} (click to change)`} disabled={busy}>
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
        <div className={`truncate text-sm font-medium ${isDone ? "text-muted-foreground" : "text-foreground"}`}>{task.title}</div>
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {where && <span className="truncate">{where}</span>}
          {!isDone && STATUS_LABEL[task.status] && task.status !== "todo" && (
            <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
              {STATUS_LABEL[task.status]}
            </Badge>
          )}
        </div>
      </button>

      {/* Person */}
      {isDone ? (
        <span className="hidden w-32 shrink-0 truncate text-xs text-muted-foreground md:block">{task.assignee?.full_name || "Unassigned"}</span>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger className="hidden w-32 shrink-0 truncate rounded px-1.5 py-1 text-left text-xs text-muted-foreground hover:bg-muted md:block" title="Reassign" disabled={busy}>
            {task.assignee?.full_name || "Unassigned"}
          </DropdownMenuTrigger>
          <DropdownMenuContent className="max-h-72 min-w-44 overflow-y-auto">
            {members.map((m) => (
              <DropdownMenuItem key={m.user_id} onClick={() => m.user_id !== task.assignee_id && onReassign(m.user_id)}>
                {m.full_name}
                {m.user_id === task.assignee_id && <Check className="ml-auto h-3.5 w-3.5" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* When */}
      <div className="w-32 shrink-0 text-right text-xs">
        {isDone ? (
          <>
            <div className={late ? "font-semibold text-destructive" : "text-emerald-600 dark:text-emerald-400"}>{late ? "Done late" : "Done on time"}</div>
            <div className="text-muted-foreground">
              {task.completed_at ? `${formatDateOnlyIST(task.completed_at)}, ${timeIST(task.completed_at)}` : ""}
            </div>
            <div className={typeof task.time_spent_minutes === "number" ? "font-medium text-foreground" : "text-muted-foreground/70"}>
              {typeof task.time_spent_minutes === "number" ? formatMinutes(task.time_spent_minutes) : "no time"}
            </div>
          </>
        ) : carried ? (
          <>
            <div className="font-semibold text-destructive">{carried}</div>
            <div className="text-muted-foreground">was due {formatDateOnlyIST(task.target_date)}</div>
          </>
        ) : (
          <div className="text-muted-foreground">due {task.target_date === today ? "today" : formatDateOnlyIST(task.target_date)}</div>
        )}
      </div>

      {/* Audited */}
      {canAudit && (
        <div className="w-28 shrink-0 text-right">
          {task.audited_at ? (
            <button
              type="button"
              onClick={() => onAudit(false)}
              disabled={busy}
              className="inline-flex flex-col items-end text-xs text-emerald-600 hover:opacity-80 dark:text-emerald-400"
              title="Audited. Click to remove the tick"
            >
              <span className="inline-flex items-center gap-1 font-medium">
                <ShieldCheck className="h-3.5 w-3.5" /> Audited
              </span>
              <span className="text-[10px] text-muted-foreground">
                {task.auditor?.full_name ? `${task.auditor.full_name}, ` : ""}
                {formatDateOnlyIST(task.audited_at)}
              </span>
            </button>
          ) : (
            <Button size="sm" variant="outline" className="h-8 px-2 text-xs" onClick={() => onAudit(true)} disabled={busy}>
              <Check className="mr-1 h-3.5 w-3.5" /> Audit
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
