"use client";

// Tasks -> Team -> Workload: who has how much, day by day. One row per
// person: Late, Today, the next 6 days, Later, and a flag for anyone
// overloaded or free. Click a number to see those tasks and give them to
// someone else or move them (with the reason). Team Leaders and owners.

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Loader2, RefreshCw, UserRoundCog, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MoveDialog } from "@/components/tasks/my-day-view";
import { patchTask, priorityMeta } from "@/components/tasks/task-quick";
import type { ActionItem } from "@/components/tasks/types";
import { todayIST } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { ListSkeleton, LoadError } from "@/components/tasks/list-skeleton";

interface Member {
  user_id: string;
  full_name: string | null;
  account_role?: string;
  team?: string | null;
}

function plusDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function dayHead(date: string): { top: string; bottom: string } {
  const d = new Date(`${date}T00:00:00Z`);
  return {
    top: d.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }),
    bottom: d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }),
  };
}

/** Column key for a task: "late", a date (today .. +6), or "later". */
function columnOf(target: string, today: string, last: string): string {
  if (target < today) return "late";
  if (target > last) return "later";
  return target;
}

function heat(n: number, late: boolean): string {
  if (!n) return "text-muted-foreground/40";
  if (late) return "bg-destructive/15 font-semibold text-destructive";
  if (n >= 6) return "bg-primary/35 font-semibold";
  if (n >= 3) return "bg-primary/20 font-medium";
  return "bg-primary/10";
}

export function TeamWorkloadView({ reloadKey, onOpenTask }: { reloadKey: number; onOpenTask: (t: ActionItem) => void }) {
  // Everyone sees the workload; owners/admins (or the task's own people) change it.
  const { user, isOwner, isAdmin } = useAuth();
  const uid = user?.id ?? "";
  const canChange = (t: ActionItem) => isOwner || isAdmin || t.assignee_id === uid || t.agent_id === uid;
  const today = todayIST();
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => plusDays(today, i)), [today]);
  const last = days[days.length - 1];
  const [members, setMembers] = useState<Member[]>([]);
  const [tasks, setTasks] = useState<ActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [team, setTeam] = useState("");
  const [cell, setCell] = useState<{ person: string; col: string } | null>(null);
  const [moving, setMoving] = useState<ActionItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [m, t] = await Promise.all([fetch("/api/account/members", { cache: "no-store" }), fetch("/api/action-items?open=true", { cache: "no-store" })]);
      const md = m.ok ? await m.json() : { members: [] };
      setMembers(((md.members ?? []) as Member[]).filter((x) => x.account_role !== "viewer"));
      const td = await t.json();
      if (!t.ok) throw new Error(td.error || "Couldn't load the tasks");
      setTasks(Array.isArray(td) ? td : []);
      setFailed(false);
    } catch (e) {
      setFailed(true);
      toast.error(e instanceof Error ? e.message : "Couldn't load the tasks");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const teams = useMemo(() => [...new Set(members.map((m) => m.team).filter((t): t is string => Boolean(t)))].sort(), [members]);
  const people = useMemo(
    () => members.filter((m) => !team || m.team === team).sort((a, b) => (a.full_name ?? "").localeCompare(b.full_name ?? "")),
    [members, team],
  );

  // person -> column -> tasks
  const grid = useMemo(() => {
    const g = new Map<string, Map<string, ActionItem[]>>();
    for (const t of tasks) {
      const col = columnOf(t.target_date, today, last);
      if (!g.has(t.assignee_id)) g.set(t.assignee_id, new Map());
      const row = g.get(t.assignee_id)!;
      if (!row.has(col)) row.set(col, []);
      row.get(col)!.push(t);
    }
    return g;
  }, [tasks, today, last]);

  const weekLoad = (id: string) => days.reduce((n, d) => n + (grid.get(id)?.get(d)?.length ?? 0), 0);
  const avg = people.length ? people.reduce((n, p) => n + weekLoad(p.user_id), 0) / people.length : 0;
  const flag = (id: string): { text: string; tone: string } | null => {
    const w = weekLoad(id);
    const late = grid.get(id)?.get("late")?.length ?? 0;
    if (w === 0 && late === 0) return { text: "Free", tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" };
    if (w >= Math.max(8, avg * 1.5)) return { text: "Overloaded", tone: "bg-destructive/10 text-destructive" };
    if (late >= 5) return { text: "Behind", tone: "bg-amber-500/10 text-amber-700 dark:text-amber-400" };
    return null;
  };

  const cellTasks = cell ? (grid.get(cell.person)?.get(cell.col) ?? []) : [];
  const cellPerson = cell ? members.find((m) => m.user_id === cell.person) : null;
  const cellLabel = !cell ? "" : cell.col === "late" ? "late" : cell.col === "later" ? "later" : cell.col === today ? "today" : `on ${dayHead(cell.col).top} ${dayHead(cell.col).bottom}`;

  const giveTo = async (t: ActionItem, m: Member) => {
    try {
      await patchTask(t.id, { assignee_id: m.user_id });
      setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, assignee_id: m.user_id, assignee: { full_name: m.full_name ?? "", avatar_url: null } } : x)));
      toast.success(`Given to ${m.full_name || "them"}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't change it");
    }
  };

  const cols: { key: string; top: string; bottom: string; late?: boolean }[] = [
    { key: "late", top: "Late", bottom: "", late: true },
    ...days.map((d, i) => ({ key: d, ...(i === 0 ? { top: "Today", bottom: dayHead(d).bottom } : dayHead(d)) })),
    { key: "later", top: "Later", bottom: "" },
  ];

  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {teams.length > 0 &&
          ["", ...teams].map((t) => (
            <button
              key={t || "all"}
              type="button"
              onClick={() => setTeam(t)}
              className={cn("rounded-full border px-2.5 py-0.5 text-xs", team === t ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:text-foreground")}
            >
              {t || "Everyone"}
            </button>
          ))}
        <span className="ml-auto text-xs text-muted-foreground">Open tasks by due date. Click a number to see them.</span>
        <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => void load()} disabled={loading} title="Refresh" aria-label="Refresh">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto pb-4">
        {loading && !tasks.length ? (
          <ListSkeleton rows={5} label="Loading the workload" />
        ) : failed && !tasks.length ? (
          <LoadError what="the workload" onRetry={() => void load()} />
        ) : (
        <table className="w-full min-w-[720px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-background px-2 py-1.5 text-left text-xs font-semibold text-muted-foreground">Person</th>
              {cols.map((c) => (
                <th key={c.key} className={cn("px-1 py-1.5 text-center text-xs font-semibold", c.late ? "text-destructive" : "text-muted-foreground")}>
                  <div>{c.top}</div>
                  {c.bottom && <div className="font-normal">{c.bottom}</div>}
                </th>
              ))}
              <th className="px-2 py-1.5 text-center text-xs font-semibold text-muted-foreground">Next 7 days</th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const f = flag(p.user_id);
              return (
                <tr key={p.user_id} className="group">
                  <td className="sticky left-0 z-10 border-t bg-background px-2 py-1.5">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium">{p.full_name || "Unnamed"}</span>
                      {f && <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium", f.tone)}>{f.text}</span>}
                    </div>
                    {p.team && <div className="text-[11px] text-muted-foreground">{p.team}</div>}
                  </td>
                  {cols.map((c) => {
                    const list = grid.get(p.user_id)?.get(c.key) ?? [];
                    const n = list.length;
                    const hours = list.reduce((h, t) => h + (t.estimated_hours ?? 0), 0);
                    const on = cell?.person === p.user_id && cell.col === c.key;
                    return (
                      <td key={c.key} className="border-t p-0.5 text-center">
                        <button
                          type="button"
                          disabled={!n}
                          onClick={() => setCell(on ? null : { person: p.user_id, col: c.key })}
                          className={cn("h-9 w-full min-w-10 rounded-md text-sm transition-colors", heat(n, Boolean(c.late)), n && "hover:ring-2 hover:ring-primary/40", on && "ring-2 ring-primary")}
                          title={n ? `${n} task${n === 1 ? "" : "s"}${hours ? ` · about ${hours} h` : ""}` : undefined}
                        >
                          {n || "·"}
                        </button>
                      </td>
                    );
                  })}
                  <td className="border-t px-2 text-center font-semibold">{weekLoad(p.user_id)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        )}
        {!loading && !people.length && <p className="py-8 text-center text-sm text-muted-foreground">No team members.</p>}

        {cell && cellTasks.length > 0 && (
          <div className="mt-4 rounded-lg border bg-card">
            <div className="flex items-center gap-2 border-b px-3 py-2 text-sm">
              <strong>{cellPerson?.full_name || "Someone"}</strong>
              <span className="text-muted-foreground">
                · {cellTasks.length} task{cellTasks.length === 1 ? "" : "s"} {cellLabel}
              </span>
              <Button variant="ghost" size="sm" className="ml-auto h-7 w-7 p-0" onClick={() => setCell(null)} aria-label="Close">
                <X className="h-4 w-4" />
              </Button>
            </div>
            <ul className="divide-y">
              {cellTasks.map((t) => (
                <li key={t.id} className="flex items-center gap-2 px-3 py-2">
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${priorityMeta(t.priority).dot}`} />
                  <button type="button" onClick={() => onOpenTask(t)} className="min-w-0 flex-1 text-left">
                    <div className="truncate text-sm font-medium">{t.title}</div>
                    <div className="truncate text-xs text-muted-foreground">{[t.contact?.name, t.target_date !== today ? t.target_date : null].filter(Boolean).join(" · ")}</div>
                  </button>
                  {canChange(t) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs">
                          <UserRoundCog className="h-3.5 w-3.5" /> Give to
                        </Button>
                      }
                    />
                    <DropdownMenuContent align="end" className="max-h-72 min-w-48 overflow-y-auto">
                      {members
                        .filter((m) => m.user_id !== t.assignee_id)
                        .map((m) => (
                          <DropdownMenuItem key={m.user_id} onClick={() => void giveTo(t, m)}>
                            {m.full_name || "Unnamed"}
                            <span className="ml-auto text-xs text-muted-foreground">{weekLoad(m.user_id)} this week</span>
                          </DropdownMenuItem>
                        ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  )}
                  {canChange(t) && (
                  <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" onClick={() => setMoving(t)}>
                    <CalendarClock className="h-3.5 w-3.5" /> Move
                  </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <MoveDialog
        task={moving}
        today={today}
        onClose={() => setMoving(null)}
        onMoved={(u) => setTasks((prev) => prev.map((x) => (x.id === u.id ? { ...x, target_date: u.target_date, due_at: u.due_at } : x)))}
      />
    </div>
  );
}
