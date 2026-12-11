"use client";

// Monthly report → Tasks / By client (docs/work-assignment.md, "Monthly
// report: task detail"). Data: GET /api/reports/monthly/tasks.

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Loader2, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatMinutes } from "@/lib/tasks/time-spent";
import { OUTCOME_LABEL, summarizeClients, type ClientMonth, type DetailRow, type Outcome } from "@/lib/reports/task-detail";

interface Detail {
  month: string;
  team: boolean;
  rows: DetailRow[];
  clients: ClientMonth[];
  truncated: boolean;
}

const OUTCOME_TONE: Record<Outcome, string> = {
  on_time: "text-emerald-700 dark:text-emerald-400",
  late: "text-amber-700 dark:text-amber-400",
  carried: "font-medium text-red-600 dark:text-red-400",
  open: "text-muted-foreground",
  cancelled: "text-muted-foreground line-through",
};

const SELECT = "h-9 rounded-md border border-border bg-muted px-2.5 text-sm outline-none focus:border-primary";
const th = "px-3 py-2 text-left text-xs font-medium text-muted-foreground whitespace-nowrap";
const td = "px-3 py-2 text-sm align-top";

const fmtDay = (d: string | null) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }) : "–";

export function TaskDetailView({
  month,
  mode,
  client,
  onClient,
  reloadKey,
}: {
  month: string;
  mode: "tasks" | "clients";
  /** Tasks filtered to this client ("" = all). */
  client: string;
  onClient: (client: string) => void;
  reloadKey: number;
}) {
  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [person, setPerson] = useState("");
  const [outcome, setOutcome] = useState<"" | Outcome>("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    (async () => {
      setLoading(true);
      try {
        const r = await fetch(`/api/reports/monthly/tasks?month=${month}`, { cache: "no-store" });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "Could not load the tasks");
        if (live) setData(d as Detail);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not load the tasks");
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [month, reloadKey]);

  const people = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.person))].sort(), [data]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) => {
      if (person && r.person !== person) return false;
      if (outcome && r.outcome !== outcome) return false;
      if (client && (r.client || "No client") !== client) return false;
      if (q && ![r.title, r.client, r.service].some((v) => v?.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [data, person, outcome, client, query]);

  // Client lines follow the person filter (e.g. "Asha's clients").
  const clients = useMemo(
    () => (person ? summarizeClients((data?.rows ?? []).filter((r) => r.person === person)) : data?.clients ?? []),
    [data, person],
  );

  if (!data) {
    return (
      <div className="flex justify-center py-12 text-muted-foreground">
        {loading ? <Loader2 className="size-5 animate-spin" /> : "Could not load the tasks."}
      </div>
    );
  }

  const minutes = rows.reduce((a, r) => a + (r.outcome === "on_time" || r.outcome === "late" ? r.time_spent_minutes ?? 0 : 0), 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {data.team && (
          <select aria-label="Person" className={SELECT} value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        )}
        {mode === "tasks" && (
          <>
            <select aria-label="Result" className={SELECT} value={outcome} onChange={(e) => setOutcome(e.target.value as "" | Outcome)}>
              <option value="">Any result</option>
              {(Object.keys(OUTCOME_LABEL) as Outcome[]).map((o) => (
                <option key={o} value={o}>
                  {OUTCOME_LABEL[o]}
                </option>
              ))}
            </select>
            <Input
              aria-label="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Task, client or service"
              className="h-9 w-56 bg-muted"
            />
            {client && (
              <button
                type="button"
                onClick={() => onClient("")}
                className="inline-flex h-9 items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2.5 text-sm text-primary"
              >
                Client: {client} <X className="size-3.5" />
              </button>
            )}
            <span className="ml-auto text-xs text-muted-foreground">
              {rows.length} task{rows.length === 1 ? "" : "s"}
              {minutes ? ` · ${formatMinutes(minutes)} on done tasks` : ""}
            </span>
          </>
        )}
      </div>
      {data.truncated && <p className="text-xs text-amber-700 dark:text-amber-300">Very large month: some tasks weren&apos;t read.</p>}

      {mode === "tasks" ? (
        <div className="overflow-auto rounded-lg border border-border">
          <table className="w-full min-w-[960px]">
            <thead className="bg-muted/50">
              <tr>
                <th className={th}>Client</th>
                <th className={th}>Task</th>
                <th className={th}>Person</th>
                <th className={th}>Due</th>
                <th className={th}>Result</th>
                <th className={th}>Done on</th>
                <th className={th}>Time spent</th>
                <th className={th}>Date moves</th>
                <th className={th}>Audited</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-sm text-muted-foreground">
                    No tasks match.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id}>
                    <td className={cn(td, "max-w-[12rem] truncate font-medium")}>{r.client || <span className="text-muted-foreground">No client</span>}</td>
                    <td className={cn(td, "max-w-[20rem]")}>
                      <span className="line-clamp-2">{r.title}</span>
                      {r.service && <span className="block text-xs text-muted-foreground">{r.service}</span>}
                    </td>
                    <td className={cn(td, "whitespace-nowrap")}>{r.person}</td>
                    <td className={cn(td, "whitespace-nowrap tabular-nums")}>{fmtDay(r.target_date)}</td>
                    <td className={cn(td, "whitespace-nowrap", OUTCOME_TONE[r.outcome])}>
                      {OUTCOME_LABEL[r.outcome]}
                      {r.days_late > 0 && ` · ${r.days_late} day${r.days_late === 1 ? "" : "s"}`}
                    </td>
                    <td className={cn(td, "whitespace-nowrap tabular-nums")}>{fmtDay(r.done_on)}</td>
                    <td className={cn(td, "whitespace-nowrap tabular-nums")}>
                      {typeof r.time_spent_minutes === "number" ? formatMinutes(r.time_spent_minutes) : r.done_on ? <span className="text-muted-foreground">not entered</span> : "–"}
                    </td>
                    <td className={cn(td, "tabular-nums")}>{r.moves || "–"}</td>
                    <td className={td}>{r.audited ? <CheckCircle2 className="size-4 text-emerald-600" aria-label="Audited" /> : ""}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-auto rounded-lg border border-border">
          <table className="w-full min-w-[900px]">
            <thead className="bg-muted/50">
              <tr>
                <th className={th}>Client</th>
                <th className={th}>Tasks</th>
                <th className={th}>Done</th>
                <th className={th}>Done late</th>
                <th className={th}>Carried forward</th>
                <th className={th}>Open</th>
                <th className={th}>Time spent</th>
                <th className={th}>People</th>
                <th className={th}>Services</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {clients.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-sm text-muted-foreground">
                    No tasks this month.
                  </td>
                </tr>
              ) : (
                clients.map((c) => (
                  <tr key={c.client} className="cursor-pointer hover:bg-muted/40" onClick={() => onClient(c.client)} title="Show this client's tasks">
                    <td className={cn(td, "max-w-[14rem] truncate font-medium text-primary")}>{c.client}</td>
                    <td className={cn(td, "tabular-nums")}>{c.tasks}</td>
                    <td className={cn(td, "tabular-nums")}>{c.done}</td>
                    <td className={cn(td, "tabular-nums", c.late > 0 && "text-amber-700 dark:text-amber-400")}>{c.late || "–"}</td>
                    <td className={cn(td, "tabular-nums", c.carried > 0 && "font-medium text-red-600 dark:text-red-400")}>{c.carried || "–"}</td>
                    <td className={cn(td, "tabular-nums")}>{c.open || "–"}</td>
                    <td className={cn(td, "whitespace-nowrap tabular-nums")}>
                      {c.minutes ? formatMinutes(c.minutes) : "–"}
                      {c.no_time > 0 && <span className="block text-xs text-muted-foreground">{c.no_time} done without time</span>}
                    </td>
                    <td className={cn(td, "max-w-[12rem] text-xs text-muted-foreground")}>{c.people.join(", ")}</td>
                    <td className={cn(td, "max-w-[14rem] text-xs text-muted-foreground")}>{c.services.join(", ") || "–"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        A month&apos;s tasks: due in it, done in it, or due earlier and still open (carried forward). Done late and days late
        use India dates. Time spent is what the person entered on Done. Date moves: due date changes made this month.
      </p>
    </div>
  );
}
