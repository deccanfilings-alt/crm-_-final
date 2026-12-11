"use client";

// Monthly report (docs/work-assignment.md, "Monthly report"): one line per
// person for a month. Team Leaders and owners see everyone; Team Members see
// themselves. Workspace hours appear for owners only. Data: GET /api/reports/monthly.
// Tabs Tasks / By client: every task of the month and one line per client
// (src/components/reports/task-detail-view.tsx).

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Download, Loader2, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DUE_CHANGE_REASONS } from "@/lib/due-change";
import { pct, type PersonMonth } from "@/lib/reports/monthly";
import { todayIST } from "@/lib/dates";
import { ExportToSheetsButton } from "@/components/google/export-to-sheets-button";
import { TaskDetailView } from "@/components/reports/task-detail-view";
import { cn } from "@/lib/utils";

type Tab = "people" | "tasks" | "clients";
const TABS: Array<[Tab, string]> = [
  ["people", "By person"],
  ["tasks", "Tasks"],
  ["clients", "By client"],
];

interface Report {
  month: string;
  team: boolean;
  workspace: boolean;
  rows: PersonMonth[];
  truncated: boolean;
}

const fmtPct = (v: number | null) => (v === null ? "–" : `${v}%`);
const fmtHours = (s: number | null) => (s === null ? "–" : (s / 3600).toFixed(1));

function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function reasonText(r: PersonMonth): string {
  const parts = DUE_CHANGE_REASONS.filter((x) => r.reasons[x.value] > 0).map((x) => `${x.label} ${r.reasons[x.value]}`);
  if (r.reasons.none > 0) parts.push(`No reason ${r.reasons.none}`);
  return parts.join(" · ");
}

export default function MonthlyReportPage() {
  const [month, setMonth] = useState(() => todayIST().slice(0, 7));
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("people");
  const [client, setClient] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const csvUrl =
    tab === "people"
      ? `/api/reports/monthly?month=${month}&format=csv`
      : `/api/reports/monthly/tasks?month=${month}&format=csv&view=${tab}`;
  const sheetTitle = { people: "Monthly report", tasks: "Monthly tasks", clients: "Monthly by client" }[tab];

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/reports/monthly?month=${month}`, { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not load the report");
      setData(d as Report);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load the report");
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = useMemo(() => {
    if (!data) return null;
    const sum = (f: (r: PersonMonth) => number) => data.rows.reduce((a, r) => a + f(r), 0);
    const reasons = [...DUE_CHANGE_REASONS.map((x) => ({ label: x.label, n: sum((r) => r.reasons[x.value]) })), { label: "No reason", n: sum((r) => r.reasons.none) }];
    return {
      due: sum((r) => r.tasks_due),
      done: sum((r) => r.tasks_done),
      onTime: sum((r) => r.tasks_on_time),
      overdue: sum((r) => r.tasks_overdue),
      moves: sum((r) => r.date_moves),
      jobsClosed: sum((r) => r.jobs_closed),
      jobsOnTime: sum((r) => r.jobs_on_time),
      jobsWithDue: sum((r) => r.jobs_closed_with_due),
      reasons,
    };
  }, [data]);

  const th = "px-3 py-2 text-left text-xs font-medium text-muted-foreground whitespace-nowrap";
  const td = "px-3 py-2 text-sm whitespace-nowrap tabular-nums";

  return (
    <div className="flex h-full w-full flex-col space-y-4 overflow-auto">
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <h1 className="mr-auto text-3xl font-bold tracking-tight">Monthly report</h1>
        <Input
          type="month"
          value={month}
          max={todayIST().slice(0, 7)}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
          className="h-9 w-44 bg-muted"
          aria-label="Month"
        />
        <Button variant="outline" size="icon" onClick={() => { void load(); setReloadKey((k) => k + 1); }} disabled={loading} title="Refresh">
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
        </Button>
        <a
          href={csvUrl}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-muted"
        >
          <Download className="size-4" /> CSV
        </a>
        <ExportToSheetsButton
          className="h-9"
          title={`${sheetTitle} ${month}`}
          getCsv={async () => {
            const r = await fetch(csvUrl);
            if (!r.ok) throw new Error("Couldn't load the report");
            return r.text();
          }}
        />
      </div>

      <div className="inline-flex w-fit shrink-0 rounded-lg border border-border p-0.5" role="tablist" aria-label="Report view">
        {TABS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={cn(
              "rounded-md px-3 py-1 text-sm font-medium",
              tab === value ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab !== "people" ? (
        <TaskDetailView
          month={month}
          mode={tab}
          client={client}
          reloadKey={reloadKey}
          onClient={(c) => {
            setClient(c);
            if (c) setTab("tasks");
          }}
        />
      ) : !data || !totals ? (
        <div className="flex justify-center py-12 text-muted-foreground">
          {loading ? <Loader2 className="size-5 animate-spin" /> : "Could not load the report."}
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {monthLabel(data.month)} · {data.team ? `${data.rows.length} people` : "your own work"}
            {data.truncated ? " · very large month: some rows weren't read" : ""}
          </p>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Tasks done" value={String(totals.done)} sub={`${totals.due} due this month`} />
            <Stat label="Done on time" value={fmtPct(pct(totals.onTime, totals.done))} sub={`${totals.overdue} still overdue`} />
            <Stat label="Due date moves" value={String(totals.moves)} sub={totals.reasons.filter((r) => r.n > 0).map((r) => `${r.label} ${r.n}`).join(" · ") || "none"} />
            <Stat label="Jobs closed" value={String(totals.jobsClosed)} sub={`${fmtPct(pct(totals.jobsOnTime, totals.jobsWithDue))} on time (with a due date)`} />
          </div>

          <div className="overflow-auto rounded-lg border border-border">
            <table className="w-full">
              <thead className="bg-muted/50">
                <tr>
                  <th className={th}>Person</th>
                  <th className={th}>Tasks due</th>
                  <th className={th}>Done</th>
                  <th className={th}>On time</th>
                  <th className={th}>Still overdue</th>
                  <th className={th}>Date moves</th>
                  <th className={th}>Reasons</th>
                  <th className={th}>Jobs closed</th>
                  <th className={th}>Jobs on time</th>
                  <th className={th}>Avg days to close</th>
                  {data.workspace ? (
                    <>
                      <th className={th}>Active hrs</th>
                      <th className={th}>Portal hrs</th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.rows.map((r) => (
                  <tr key={r.user_id}>
                    <td className={`${td} font-medium`}>{r.name}</td>
                    <td className={td}>{r.tasks_due}</td>
                    <td className={td}>{r.tasks_done}</td>
                    <td className={td}>{fmtPct(pct(r.tasks_on_time, r.tasks_done))}</td>
                    <td className={`${td} ${r.tasks_overdue > 0 ? "text-red-600 dark:text-red-400" : ""}`}>{r.tasks_overdue}</td>
                    <td className={td}>{r.date_moves}</td>
                    <td className={`${td} text-xs text-muted-foreground`}>{reasonText(r) || "–"}</td>
                    <td className={td}>{r.jobs_closed}</td>
                    <td className={td}>{r.jobs_closed_with_due ? `${r.jobs_on_time}/${r.jobs_closed_with_due}` : "–"}</td>
                    <td className={td}>{r.avg_days_to_close ?? "–"}</td>
                    {data.workspace ? (
                      <>
                        <td className={td}>{fmtHours(r.active_seconds)}</td>
                        <td className={td}>{fmtHours(r.portal_seconds)}</td>
                      </>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            On time: done on or before the task&apos;s target date. Date moves: a set due date moved or cleared this month,
            counted for whoever has the task or job now. Jobs on time: closed on or before the due date, out of those with one.
          </p>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 truncate text-xs text-muted-foreground" title={sub}>
        {sub}
      </p>
    </div>
  );
}
