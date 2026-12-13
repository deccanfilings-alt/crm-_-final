"use client";

// Tasks -> Compliance -> Report: for filings due in a month, how many were
// filed on time, late, or are still open; by filing and by person. Also
// when the calendar last made a task. GET /api/compliance/report.

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { Input } from "@/components/ui/input";
import { formatDateTimeIST, todayIST } from "@/lib/dates";
import { onTimeRate, type ReportLine } from "@/lib/compliance/report";
import { cn } from "@/lib/utils";
import { api, type ComplianceType, type Member } from "./shared";

interface Report {
  ready: boolean;
  month: string;
  overall: ReportLine;
  byType: ReportLine[];
  byPerson: ReportLine[];
  last_made: string | null;
}

function Tile({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("text-2xl font-bold", tone)}>{value}</div>
    </div>
  );
}

function Table({ title, lines, nameOf }: { title: string; lines: ReportLine[]; nameOf: (key: string) => string }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[520px] text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="px-3 py-2 text-left font-medium" />
              <th className="px-2 py-2 text-right font-medium">Due</th>
              <th className="px-2 py-2 text-right font-medium">On time</th>
              <th className="px-2 py-2 text-right font-medium">Late</th>
              <th className="px-2 py-2 text-right font-medium">Open</th>
              <th className="px-3 py-2 text-right font-medium">On-time rate</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {lines.map((l) => {
              const rate = onTimeRate(l);
              return (
                <tr key={l.key}>
                  <td className="px-3 py-1.5 font-medium">{nameOf(l.key)}</td>
                  <td className="px-2 py-1.5 text-right">{l.total}</td>
                  <td className="px-2 py-1.5 text-right text-emerald-600">{l.on_time || "·"}</td>
                  <td className={cn("px-2 py-1.5 text-right", l.late && "font-medium text-destructive")}>{l.late || "·"}</td>
                  <td className="px-2 py-1.5 text-right">
                    {l.open || "·"}
                    {l.overdue > 0 && <span className="ml-1 text-xs text-destructive">({l.overdue} past due)</span>}
                  </td>
                  <td className="px-3 py-1.5 text-right">{rate === null ? "—" : `${rate}%`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function ReportSection({ types, members, reloadKey }: { types: ComplianceType[]; members: Member[]; reloadKey: number }) {
  const [month, setMonth] = useState(todayIST().slice(0, 7));
  const [report, setReport] = useState<Report | null>(null);
  const loading = report?.month !== month;

  useEffect(() => {
    let live = true;
    api<Report>(`/api/compliance/report?month=${month}`)
      .then((r) => live && setReport(r))
      .catch((e) => toast.error(e instanceof Error ? e.message : "Couldn't load the report"));
    return () => {
      live = false;
    };
  }, [month, reloadKey]);

  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? "A removed filing";
  const personName = (id: string) => (id === "none" ? "Nobody" : (members.find((m) => m.user_id === id)?.full_name ?? "A former member"));
  const o = report?.overall;
  const rate = o ? onTimeRate(o) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          Legal due dates in
          <Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-9 w-40" />
        </label>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        {report?.last_made && <span className="ml-auto text-xs text-muted-foreground">Calendar last made a task {formatDateTimeIST(report.last_made)}</span>}
      </div>

      {o && o.total === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No calendar tasks are due in this month.</div>
      ) : o ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Tile label="Due this month" value={o.total} />
            <Tile label="Filed on time" value={o.on_time} tone="text-emerald-600" />
            <Tile label="Filed late" value={o.late} tone={o.late ? "text-destructive" : undefined} />
            <Tile label="Still open" value={o.open} tone={o.overdue ? "text-destructive" : undefined} />
            <Tile label="On-time rate" value={rate === null ? "—" : `${rate}%`} />
          </div>
          <Table title="By filing" lines={report!.byType} nameOf={typeName} />
          <Table title="By person" lines={report!.byPerson} nameOf={personName} />
          <p className="text-xs text-muted-foreground">
            Filed = the task is done. The filed day is the one entered on the board, or else the day it was marked done. On time = on or before the legal due date (after any extension).
          </p>
        </>
      ) : null}
    </div>
  );
}
