// Compliance report: for the filings due in a month, how many were filed on
// time, late, or are still open; by filing and by person. Pure, so tested.
// "Filed" means the task is Done; the filed day is filed_on (migration 107)
// or else the day it was marked done (IST).

import { toISTDateString } from "@/lib/dates";

export interface ReportTask {
  status: string;
  legal_due_date: string | null;
  compliance_type_id: string | null;
  assignee_id: string | null;
  completed_at?: string | null;
  filed_on?: string | null;
}

export interface ReportLine {
  key: string;
  total: number;
  on_time: number;
  late: number;
  open: number;
  /** Still open and past the legal date. */
  overdue: number;
}

export function filedDay(t: ReportTask): string | null {
  if (t.status !== "completed") return null;
  if (t.filed_on) return t.filed_on;
  return t.completed_at ? toISTDateString(t.completed_at) : null;
}

function add(map: Map<string, ReportLine>, key: string, t: ReportTask, today: string) {
  if (!map.has(key)) map.set(key, { key, total: 0, on_time: 0, late: 0, open: 0, overdue: 0 });
  const l = map.get(key)!;
  l.total += 1;
  const filed = filedDay(t);
  const legal = t.legal_due_date ?? "";
  if (t.status === "completed") {
    if (filed && legal && filed > legal) l.late += 1;
    else l.on_time += 1;
  } else {
    l.open += 1;
    if (legal && legal < today) l.overdue += 1;
  }
}

export function buildReport(tasks: ReportTask[], today: string): { overall: ReportLine; byType: ReportLine[]; byPerson: ReportLine[] } {
  const all = new Map<string, ReportLine>();
  const byType = new Map<string, ReportLine>();
  const byPerson = new Map<string, ReportLine>();
  for (const t of tasks) {
    if (t.status === "cancelled" || !t.compliance_type_id) continue;
    add(all, "all", t, today);
    add(byType, t.compliance_type_id, t, today);
    add(byPerson, t.assignee_id ?? "none", t, today);
  }
  const empty = { key: "all", total: 0, on_time: 0, late: 0, open: 0, overdue: 0 };
  const sort = (m: Map<string, ReportLine>) => [...m.values()].sort((a, b) => b.total - a.total);
  return { overall: all.get("all") ?? empty, byType: sort(byType), byPerson: sort(byPerson) };
}

/** Share filed on time, of those filed (0-100), or null when none are filed. */
export function onTimeRate(l: ReportLine): number | null {
  const filed = l.on_time + l.late;
  return filed ? Math.round((l.on_time / filed) * 100) : null;
}
