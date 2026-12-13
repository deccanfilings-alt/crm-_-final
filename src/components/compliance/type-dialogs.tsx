"use client";

// Tasks -> Compliance -> Calendar: edit or add a filing, and government extensions.

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { todayIST } from "@/lib/dates";
import { addDays, describeRule, formatDue, nextOccurrences, occurrencesBetween, type ComplianceRule } from "@/lib/compliance/schedule";
import { SELECT_CLASS, api, type ComplianceType } from "./shared";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const TEAMS = ["GST", "Income Tax", "ROC", "RO", "Startup registration"];

// ── Edit / add a filing ────────────────────────────────────────────────────
export function EditTypeDialog({ type, open, onClose, onSaved }: { type: ComplianceType | null; open: boolean; onClose: () => void; onSaved: () => void }) {
  const isNew = !type;
  const [name, setName] = useState("");
  const [team, setTeam] = useState("");
  const [kind, setKind] = useState<ComplianceRule["kind"]>("monthly");
  const [day, setDay] = useState(20);
  const [monthsAfter, setMonthsAfter] = useState(1);
  const [month, setMonth] = useState(7);
  const [yearsAfter, setYearsAfter] = useState(1);
  const [daysBefore, setDaysBefore] = useState(3);
  const [priority, setPriority] = useState("normal");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const r = type?.rule;
    setName(type?.name ?? "");
    setTeam(type?.team ?? "");
    setKind(r?.kind ?? "monthly");
    setDay(r && r.kind !== "yearly" ? r.day : r?.kind === "yearly" ? r.dates[0].day : 20);
    setMonthsAfter(r && r.kind !== "yearly" ? r.months_after : 1);
    setMonth(r?.kind === "yearly" ? r.dates[0].month : 7);
    setYearsAfter(r?.kind === "yearly" ? r.dates[0].years_after_fy_start : 1);
    setDaysBefore(type?.target_days_before ?? 3);
    setPriority(type?.priority ?? "normal");
    setNotes(type?.notes ?? "");
  }, [open, type]);

  // A yearly rule with several dates (advance tax) keeps its dates; only the rest can change here.
  const fixedDates = type?.rule.kind === "yearly" && type.rule.dates.length > 1;

  const rule: ComplianceRule = useMemo(() => {
    if (fixedDates && type) return type.rule;
    if (kind === "yearly") {
      const label = type?.rule.kind === "yearly" ? type.rule.dates[0].label : undefined;
      return { kind: "yearly", dates: [{ ...(label ? { label } : {}), month, day, years_after_fy_start: yearsAfter }] };
    }
    // Keep special months/quarters (e.g. TDS in March) when changing the main day.
    const keep = type?.rule.kind === kind ? type.rule : null;
    if (kind === "monthly") return { kind, day, months_after: monthsAfter, ...(keep?.kind === "monthly" && keep.by_month ? { by_month: keep.by_month } : {}) };
    return { kind, day, months_after: monthsAfter, ...(keep?.kind === "quarterly" && keep.by_quarter ? { by_quarter: keep.by_quarter } : {}) };
  }, [fixedDates, type, kind, day, monthsAfter, month, yearsAfter]);

  const preview = useMemo(() => {
    try {
      return nextOccurrences(rule, todayIST(), 3);
    } catch {
      return [];
    }
  }, [rule]);

  const save = async () => {
    if (!name.trim()) return toast.error("Give the filing a name");
    setSaving(true);
    try {
      const body = { name: name.trim(), team: team.trim() || null, rule, target_days_before: daysBefore, priority, notes: notes.trim() || null };
      if (isNew) await api("/api/compliance/types", { method: "POST", body: JSON.stringify(body) });
      else await api(`/api/compliance/types/${type.id}`, { method: "PATCH", body: JSON.stringify(body) });
      toast.success(isNew ? "Filing added" : "Saved. New tasks follow the change; tasks already made keep their dates.");
      onSaved();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setSaving(false);
    }
  };

  const num = (v: string, min: number, max: number) => Math.min(max, Math.max(min, Number(v) || min));

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isNew ? "Add a filing" : `Edit ${type.name}`}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs">Name</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} className="h-9" placeholder="e.g. GSTR-1 (monthly)" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Team</Label>
              <Input value={team} onChange={(e) => setTeam(e.target.value)} className="h-9" list="compliance-teams" placeholder="e.g. GST" />
              <datalist id="compliance-teams">
                {TEAMS.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </div>
          </div>

          {fixedDates ? (
            <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
              <span className="text-muted-foreground">Due dates: </span>
              {describeRule(rule)}
            </div>
          ) : (
            <>
              <div className="space-y-1">
                <Label className="text-xs">Repeats</Label>
                <select value={kind} onChange={(e) => setKind(e.target.value as ComplianceRule["kind"])} className={`${SELECT_CLASS} w-full`} disabled={!isNew}>
                  <option value="monthly">Every month</option>
                  <option value="quarterly">Every quarter (Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar)</option>
                  <option value="yearly">Once a year (per financial year)</option>
                </select>
              </div>
              {kind === "yearly" ? (
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Day</Label>
                    <Input type="number" min={1} max={31} value={day} onChange={(e) => setDay(num(e.target.value, 1, 31))} className="h-9" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Month</Label>
                    <select value={month} onChange={(e) => setMonth(Number(e.target.value))} className={`${SELECT_CLASS} w-full`}>
                      {MONTHS.map((m, i) => (
                        <option key={m} value={i + 1}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Year</Label>
                    <select value={yearsAfter} onChange={(e) => setYearsAfter(Number(e.target.value))} className={`${SELECT_CLASS} w-full`}>
                      <option value={0}>FY start year (2025 for FY 25-26)</option>
                      <option value={1}>FY end year (2026 for FY 25-26)</option>
                      <option value={2}>Year after (2027 for FY 25-26)</option>
                    </select>
                  </div>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Due on day</Label>
                    <Input type="number" min={1} max={31} value={day} onChange={(e) => setDay(num(e.target.value, 1, 31))} className="h-9" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">{kind === "monthly" ? "Months after the month" : "Months after the quarter ends"}</Label>
                    <Input type="number" min={0} max={24} value={monthsAfter} onChange={(e) => setMonthsAfter(num(e.target.value, 0, 24))} className="h-9" />
                  </div>
                </div>
              )}
              <p className="text-xs text-muted-foreground">Rule: {describeRule(rule)}</p>
            </>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs">Target: days before the legal date</Label>
              <Input type="number" min={0} max={60} value={daysBefore} onChange={(e) => setDaysBefore(num(e.target.value, 0, 60))} className="h-9" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Priority</Label>
              <select value={priority} onChange={(e) => setPriority(e.target.value)} className={`${SELECT_CLASS} w-full`}>
                <option value="urgent">Urgent</option>
                <option value="high">High</option>
                <option value="normal">Normal</option>
                <option value="low">Low</option>
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Notes (added to each task)</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} className="h-9" placeholder="e.g. Ask the client for sales bills by the 5th" />
          </div>

          {preview.length > 0 && (
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
              <div className="mb-1 font-medium">Next due dates</div>
              {preview.map((o) => (
                <div key={o.key} className="flex justify-between">
                  <span className="text-muted-foreground">{o.label}</span>
                  <span>{formatDue(o.due)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {isNew ? "Add filing" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Government extension ───────────────────────────────────────────────────
export function ExtendDialog({ type, onClose, onSaved }: { type: ComplianceType | null; onClose: () => void; onSaved: () => void }) {
  const today = todayIST();
  const periods = useMemo(() => (type ? occurrencesBetween(type.rule, addDays(today, -90), addDays(today, 400)).slice(0, 10) : []), [type, today]);
  const [periodKey, setPeriodKey] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const overrides = useMemo(() => new Map((type?.overrides ?? []).map((o) => [o.period_key, o])), [type]);
  const period = periods.find((p) => p.key === periodKey);
  const current = period ? overrides.get(period.key) : undefined;

  useEffect(() => {
    if (!type) return;
    const first = periods.find((p) => p.due >= today) ?? periods[0];
    setPeriodKey(first?.key ?? "");
    setNote("");
  }, [type, periods, today]);

  useEffect(() => {
    if (period) setDate(overrides.get(period.key)?.due_date ?? period.due);
  }, [period, overrides]);

  if (!type) return null;

  const send = async (remove: boolean) => {
    if (!period) return;
    setSaving(true);
    try {
      const r = remove
        ? await api<{ moved: number }>(`/api/compliance/types/${type.id}/extension?period_key=${encodeURIComponent(period.key)}`, { method: "DELETE" })
        : await api<{ moved: number }>(`/api/compliance/types/${type.id}/extension`, { method: "POST", body: JSON.stringify({ period_key: period.key, due_date: date, note }) });
      toast.success(`${remove ? "Back to the normal date" : `Moved to ${formatDue(date)}`}. ${r.moved} open task${r.moved === 1 ? "" : "s"} updated.`);
      onSaved();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Extend a date: {type.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <p className="text-xs text-muted-foreground">
            When the government extends a due date, change it here once. Every open task for that period moves, with &quot;Govt extension&quot; in its history.
          </p>
          <div className="space-y-1">
            <Label className="text-xs">Period</Label>
            <select value={periodKey} onChange={(e) => setPeriodKey(e.target.value)} className={`${SELECT_CLASS} w-full`}>
              {periods.map((p) => {
                const o = overrides.get(p.key);
                return (
                  <option key={p.key} value={p.key}>
                    {p.label}: {o ? `${formatDue(o.due_date)} (extended from ${formatDue(p.due)})` : formatDue(p.due)}
                  </option>
                );
              })}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs">New legal due date</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Note (optional)</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} className="h-9" placeholder="e.g. CBIC notification" />
            </div>
          </div>
        </div>
        <DialogFooter className="gap-2">
          {current && (
            <Button variant="outline" onClick={() => void send(true)} disabled={saving} className="mr-auto">
              Remove extension
            </Button>
          )}
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void send(false)} disabled={saving || !period || !date || date === (current?.due_date ?? period?.due)}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Save date
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
