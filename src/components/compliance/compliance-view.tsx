"use client";

// The Compliance page (/compliance), for everyone. Only owners and admins add,
// edit, extend or switch off a filing type (its due-date rule).
// docs/work-assignment.md, "Compliance calendar".
//   Upcoming  the due dates of the next 40 days (and late ones), with clients
//             and how many of their tasks are done.
//   Filings   every filing with its due-date rule, next due date, target,
//             clients, on/off, edit and government extensions.
//   Clients   which filings each client has and who does them.
//   "Set up clients" (SetupWizard) is the one main action; the other ways to
//   add, the spreadsheet import and "Make tasks now" (the nightly job does the
//   same on its own) sit in the ⋯ menu next to it.

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  BarChart3,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  KanbanSquare,
  ChevronRight,
  ListChecks,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UserPlus,
  UserRoundCog,
  Users,
  Wand2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { todayIST } from "@/lib/dates";
import { addDays, describeRule, formatDue, frequencyLabel, nextOccurrences, occurrencesBetween, targetDate } from "@/lib/compliance/schedule";
import { DEFAULT_COMPLIANCE_TYPES, LATER_DEFAULT_CODES } from "@/lib/compliance/defaults";
import { AddClientsDialog } from "./add-clients-dialog";
import { AddFilingsDialog } from "./add-filings-dialog";
import { PeriodBoard } from "./period-board";
import { ReportSection } from "./report-section";
import { ClientGrid } from "./client-grid";
import { ImportDialog } from "./import-dialog";
import { SetupWizard } from "./setup-wizard";
import { EditTypeDialog, ExtendDialog } from "./type-dialogs";
import { ListSkeleton, LoadError } from "@/components/tasks/list-skeleton";
import { useAuth } from "@/hooks/use-auth";
import { registrationLabel } from "@/lib/compliance/gstin";
import { OTHER_TEAM, SELECT_CLASS, api, teamOrder, useComplianceTypes, useMembers, type ClientFiling, type ComplianceType } from "./shared";

type Section = "upcoming" | "filings" | "clients" | "report";

interface Progress {
  type_id: string;
  period: string;
  total: number;
  done: number;
  open: number;
}

const DAY_MS = 86_400_000;
function daysFrom(today: string, date: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
}
/** "today", "tomorrow", "in 9 days", "3 days late" */
function whenLabel(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "1 day late";
  return days > 0 ? `in ${days} days` : `${-days} days late`;
}
function whenTone(days: number): string {
  if (days < 0) return "bg-destructive/15 text-destructive";
  if (days <= 7) return "bg-red-500/10 text-red-600 dark:text-red-400";
  if (days <= 15) return "bg-amber-500/10 text-amber-700 dark:text-amber-400";
  return "bg-muted text-muted-foreground";
}
function WhenChip({ days }: { days: number }) {
  return <span className={cn("inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium", whenTone(days))}>{whenLabel(days)}</span>;
}
/** "Fri 20 Dec" (with the year when it isn't this year). */
function dayHeading(date: string, today: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" };
  if (date.slice(0, 4) !== today.slice(0, 4)) opts.year = "numeric";
  return d.toLocaleDateString("en-GB", opts);
}
/** The legal due date of a period, after any government extension. */
function dueOf(t: ComplianceType, key: string, normal: string): { due: string; extended: boolean } {
  const ext = t.overrides?.find((o) => o.period_key === key);
  return ext ? { due: ext.due_date, extended: true } : { due: normal, extended: false };
}

interface MakeResult {
  ready: boolean;
  created: number;
  already: number;
  unassigned: { client: string; filing: string; period: string }[];
}

export function ComplianceView() {
  const [section, setSection] = useState<Section>("upcoming");
  const { ready, types, failed, reload } = useComplianceTypes();
  const members = useMembers();
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<MakeResult | null>(null);
  const [typeFilter, setTypeFilter] = useState("");
  const [addClientsTo, setAddClientsTo] = useState<string | null>(null);
  const [addFilingsOpen, setAddFilingsOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [clientsKey, setClientsKey] = useState(0);
  const totalClients = types.reduce((n, t) => n + (t.clients ?? 0), 0);
  const changed = () => {
    reload();
    setClientsKey((k) => k + 1);
  };
  const showClients = (id: string) => {
    setTypeFilter(id);
    setSection("clients");
  };

  const makeNow = async () => {
    setMaking(true);
    try {
      const r = await api<MakeResult>("/api/compliance/generate", { method: "POST" });
      if (!r.ready) return toast.error("The database update (migration 106) isn't in yet.");
      setMade(r);
      changed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't make the tasks");
    } finally {
      setMaking(false);
    }
  };

  if (ready === null) return <ListSkeleton label="Loading the compliance calendar" />;
  if (failed && types.length === 0) return <LoadError what="the compliance calendar" onRetry={reload} />;
  if (!ready)
    return (
      <div className="mx-auto mt-8 max-w-lg rounded-xl border border-dashed p-6 text-center text-sm">
        <CalendarRange className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50" />
        <p className="font-medium">The compliance calendar is almost ready.</p>
        <p className="mt-1 text-muted-foreground">It needs one database update (migration 106). Once that&apos;s run, this page fills in.</p>
      </div>
    );

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-lg bg-muted p-0.5 text-xs font-medium" role="group" aria-label="Section">
          {(
            [
              ["upcoming", CalendarDays, "Upcoming"],
              ["filings", ListChecks, "Filings"],
              ["clients", Users, "Clients"],
              ["report", BarChart3, "Report"],
            ] as const
          ).map(([value, Icon, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setSection(value)}
              aria-pressed={section === value}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-all",
                section === value ? "bg-background font-semibold text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={changed} title="Refresh" aria-label="Refresh">
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Button size="sm" className="h-8 gap-1.5" onClick={() => setSetupOpen(true)} disabled={!types.length}>
            <UserPlus className="h-4 w-4" /> Set up clients
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="outline" size="sm" className="h-8 w-8 p-0" aria-label="More ways to add" disabled={!types.length}>
                  {making ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="w-60 text-xs">
              <DropdownMenuItem onClick={() => setAddClientsTo("")}>
                <Users className="mr-2 h-3.5 w-3.5" /> Add clients to one filing
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setAddFilingsOpen(true)}>
                <ListChecks className="mr-2 h-3.5 w-3.5" /> Add filings to one client
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setImportOpen(true)}>
                <Upload className="mr-2 h-3.5 w-3.5" /> Upload a spreadsheet (CSV)
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void makeNow()} disabled={making}>
                <Wand2 className="mr-2 h-3.5 w-3.5" /> Make tasks now (normally nightly)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {types.length > 0 && totalClients === 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3 text-sm">
          <UserPlus className="h-5 w-5 shrink-0 text-primary" />
          <div className="min-w-[220px] flex-1">
            <p className="font-medium">Next step: tell the CRM which clients file what.</p>
            <p className="text-xs text-muted-foreground">
              The due dates are in. Once clients are set up, a task is made for each client about 40 days before every due date, on its own.
            </p>
          </div>
          <Button size="sm" className="h-8" onClick={() => setSetupOpen(true)}>
            Set up clients
          </Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto pb-6 pr-1">
        {section === "upcoming" ? (
          <UpcomingSection types={types} reloadKey={clientsKey} onShowClients={showClients} />
        ) : section === "report" ? (
          <ReportSection types={types} members={members} reloadKey={clientsKey} />
        ) : section === "filings" ? (
          <FilingsSection types={types} reload={reload} onShowClients={showClients} onAddClients={(id) => setAddClientsTo(id)} />
        ) : (
          <ClientsSection key={clientsKey} types={types} members={members} typeFilter={typeFilter} setTypeFilter={setTypeFilter} onChanged={reload} onSetup={() => setSetupOpen(true)} />
        )}
      </div>

      <AddClientsDialog
        open={addClientsTo !== null}
        typeId={addClientsTo || undefined}
        onClose={() => setAddClientsTo(null)}
        onAdded={changed}
        types={types}
        members={members}
      />
      <AddFilingsDialog open={addFilingsOpen} onClose={() => setAddFilingsOpen(false)} onAdded={changed} types={types} members={members} />
      {setupOpen && (
        <SetupWizard
          onClose={() => setSetupOpen(false)}
          onAdded={changed}
          onUpload={() => {
            setSetupOpen(false);
            setImportOpen(true);
          }}
          types={types}
          members={members}
        />
      )}
      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} onDone={changed} />

      <Dialog open={made !== null} onOpenChange={(o) => !o && setMade(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Tasks made</DialogTitle>
          </DialogHeader>
          {made && (
            <div className="space-y-2 text-sm">
              <p>
                <strong>{made.created}</strong> new task{made.created === 1 ? "" : "s"} for due dates in the next 40 days. {made.already} were already there.
              </p>
              {made.unassigned.length > 0 && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2">
                  <p className="mb-1 font-medium text-amber-700 dark:text-amber-400">Nobody to give these to (set the client&apos;s Handled by, or a person on the filing):</p>
                  <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
                    {made.unassigned.map((u, i) => (
                      <li key={i}>
                        {u.client}: {u.filing} · {u.period}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setMade(null)}>OK</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Upcoming ────────────────────────────────────────────────────────────────
interface UpcomingItem {
  type: ComplianceType;
  key: string;
  label: string;
  due: string;
  extended: boolean;
  days: number;
  progress?: Progress;
}

function UpcomingSection({
  types,
  reloadKey,
  onShowClients,
}: {
  types: ComplianceType[];
  reloadKey: number;
  onShowClients: (typeId: string) => void;
}) {
  const today = todayIST();
  const [progress, setProgress] = useState<Map<string, Progress>>(new Map());
  const [team, setTeam] = useState("");
  const [range, setRange] = useState(40);
  const [board, setBoard] = useState<UpcomingItem | null>(null);
  const [progressKey, setProgressKey] = useState(0);
  const teams = useMemo(() => teamOrder(types.filter((t) => t.active).map((t) => t.team)), [types]);

  useEffect(() => {
    let live = true;
    api<{ ready: boolean; periods: Progress[] }>("/api/compliance/progress")
      .then((d) => live && setProgress(new Map(d.periods.map((p) => [`${p.type_id}|${p.period}`, p]))))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [reloadKey, progressKey]);

  const { late, byDay } = useMemo(() => {
    const items: UpcomingItem[] = [];
    for (const t of types) {
      if (!t.active || (team && (t.team || OTHER_TEAM) !== team)) continue;
      for (const o of occurrencesBetween(t.rule, addDays(today, -60), addDays(today, range))) {
        const { due, extended } = dueOf(t, o.key, o.due);
        const days = daysFrom(today, due);
        const p = progress.get(`${t.id}|${o.key}`);
        if (days > range) continue;
        if (days < 0 && !(p && p.open > 0)) continue; // past: only while tasks are still open
        items.push({ type: t, key: o.key, label: o.label, due, extended, days, progress: p });
      }
    }
    items.sort((a, b) => a.due.localeCompare(b.due) || (b.type.clients ?? 0) - (a.type.clients ?? 0) || a.type.name.localeCompare(b.type.name));
    const map = new Map<string, UpcomingItem[]>();
    for (const i of items.filter((x) => x.days >= 0)) {
      if (!map.has(i.due)) map.set(i.due, []);
      map.get(i.due)!.push(i);
    }
    return { late: items.filter((x) => x.days < 0), byDay: [...map.entries()] };
  }, [types, team, range, today, progress]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {["", ...teams].map((t) => (
          <button
            key={t || "all"}
            type="button"
            onClick={() => setTeam(t)}
            className={cn(
              "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
              team === t ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t || "All teams"}
          </button>
        ))}
        <select value={range} onChange={(e) => setRange(Number(e.target.value))} className={cn(SELECT_CLASS, "ml-auto h-8 text-xs")} aria-label="How far ahead">
          <option value={40}>Next 40 days</option>
          <option value={90}>Next 90 days</option>
        </select>
      </div>

      {late.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-destructive">Late: due date passed, tasks still open</h3>
          <div className="divide-y rounded-lg border border-destructive/30 bg-card">
            {late.map((i) => (
              <UpcomingRow key={`${i.type.id}|${i.key}`} item={i} today={today} onShowClients={onShowClients} onOpenBoard={setBoard} />
            ))}
          </div>
        </section>
      )}

      {!byDay.length && !late.length && (
        <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">Nothing due in the next {range} days.{range < 90 && " Pick Next 90 days to look further ahead."}</div>
      )}

      {byDay.map(([day, items]) => {
        const withClients = items.filter((i) => (i.type.clients ?? 0) > 0);
        const without = items.filter((i) => !(i.type.clients ?? 0));
        return (
          <section key={day} className="space-y-1.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              {dayHeading(day, today)} <WhenChip days={items[0].days} />
            </h3>
            {withClients.length > 0 && (
              <div className="divide-y rounded-lg border bg-card">
                {withClients.map((i) => (
                  <UpcomingRow key={`${i.type.id}|${i.key}`} item={i} today={today} onShowClients={onShowClients} onOpenBoard={setBoard} />
                ))}
              </div>
            )}
            {without.length > 0 && (
              <p className="px-1 text-xs text-muted-foreground/80">
                {withClients.length ? "Also due (no clients set up): " : "Due (no clients set up): "}
                {without.map((i) => i.type.name).join(" · ")}
              </p>
            )}
          </section>
        );
      })}

      {board && (
        <PeriodBoard
          open
          onClose={() => setBoard(null)}
          onChanged={() => setProgressKey((k) => k + 1)}
          typeId={board.type.id}
          typeName={board.type.name}
          period={board.key}
          periodLabel={board.label}
          legalDue={board.due}
        />
      )}
    </div>
  );
}

function UpcomingRow({
  item: i,
  today,
  onShowClients,
  onOpenBoard,
}: {
  item: UpcomingItem;
  today: string;
  onShowClients: (typeId: string) => void;
  onOpenBoard: (i: UpcomingItem) => void;
}) {
  const clients = i.type.clients ?? 0;
  const target = targetDate(i.due, i.type.target_days_before, today);
  const p = i.progress;
  const pct = p && p.total ? Math.round((p.done / p.total) * 100) : 0;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
      <button type="button" onClick={() => onOpenBoard(i)} className="min-w-[200px] flex-1 text-left" title="Open the board for this period">
        <div className="flex items-center gap-1.5 text-sm font-medium hover:underline">
          {i.type.name}
          {i.extended && (
            <Badge variant="outline" className="h-4 border-amber-500/40 px-1 text-[10px] text-amber-600">
              extended
            </Badge>
          )}
          {i.days < 0 && <WhenChip days={i.days} />}
        </div>
        <div className="text-xs text-muted-foreground">
          For {i.label}
          {i.days < 0 && ` · was due ${formatDue(i.due)}`}
          {i.days >= 0 && target < i.due && ` · finish by ${formatDue(target)}`}
        </div>
      </button>
      <button type="button" onClick={() => onShowClients(i.type.id)} className="w-20 text-left text-xs hover:underline" title="See the clients">
        {clients} client{clients === 1 ? "" : "s"}
      </button>
      <Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => onOpenBoard(i)}>
        <KanbanSquare className="h-3.5 w-3.5" /> Board
      </Button>
      <div className="w-48 text-xs">
        {p ? (
          <div className="space-y-1">
            <div className="flex justify-between">
              <span className={cn("font-medium", p.done === p.total && "text-emerald-600 dark:text-emerald-400")}>
                {p.done === p.total ? "All done" : `${p.done} of ${p.total} done`}
              </span>
              {p.open > 0 && <span className="text-muted-foreground">{p.open} open</span>}
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className={cn("h-full rounded-full", p.done === p.total ? "bg-emerald-500" : "bg-primary")} style={{ width: `${pct}%` }} />
            </div>
          </div>
        ) : i.days <= 40 ? (
          <span className="text-amber-600" title="The nightly job makes them; ⋯ → Make tasks now does it straight away">
            No tasks yet: made tonight
          </span>
        ) : (
          <span className="text-muted-foreground">Tasks appear {formatDue(addDays(i.due, -40))}</span>
        )}
      </div>
    </div>
  );
}

// ── Filings ─────────────────────────────────────────────────────────────────
function FilingsSection({
  types,
  reload,
  onShowClients,
  onAddClients,
}: {
  types: ComplianceType[];
  reload: () => void;
  onShowClients: (typeId: string) => void;
  onAddClients: (typeId: string) => void;
}) {
  // Filing types (their due-date rules) are for owners and admins (14 Dec 2026).
  const { isOwner, isAdmin } = useAuth();
  const canManage = isOwner || isAdmin;
  const [seeding, setSeeding] = useState(false);
  const [editing, setEditing] = useState<ComplianceType | null | "new">(null);
  const [extending, setExtending] = useState<ComplianceType | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const today = todayIST();
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? types.filter((t) => [t.name, t.team, t.code].some((v) => v?.toLowerCase().includes(q))) : types;
  }, [types, query]);
  const teams = useMemo(() => teamOrder(shown.map((t) => t.team)), [shown]);

  // Standard filings added after this account loaded the standard set (e.g. PMT-06).
  const newDefaults = useMemo(() => {
    const have = new Set(types.map((t) => t.code));
    return DEFAULT_COMPLIANCE_TYPES.filter((d) => LATER_DEFAULT_CODES.includes(d.code) && !have.has(d.code));
  }, [types]);

  const seed = async (codes?: string[]) => {
    setSeeding(true);
    try {
      const r = await api<{ added: number }>("/api/compliance/types", { method: "POST", body: JSON.stringify({ seed: true, ...(codes ? { codes } : {}) }) });
      toast.success(`${r.added} filings added to the calendar`);
      reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't load them");
    } finally {
      setSeeding(false);
    }
  };

  const setActive = async (t: ComplianceType, active: boolean) => {
    try {
      await api(`/api/compliance/types/${t.id}`, { method: "PATCH", body: JSON.stringify({ active }) });
      toast.success(active ? `${t.name} is on` : `${t.name} is off: no new tasks`);
      reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't change it");
    }
  };

  const toggleTeam = (team: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (next.has(team)) next.delete(team);
      else next.add(team);
      return next;
    });

  if (!types.length)
    return (
      <div className="mx-auto mt-6 max-w-lg rounded-xl border border-dashed p-6 text-center text-sm">
        <CalendarRange className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50" />
        <p className="font-medium">No filings in the calendar yet.</p>
        <p className="mt-1 text-muted-foreground">
          Load the standard Indian due dates: GST (monthly, QRMP, annual), TDS, advance tax, ITR, tax audit, ROC, Telangana PT and PF. You can edit or switch off any of them afterwards.
        </p>
        {!canManage ? (
          <p className="mt-4 text-muted-foreground">An owner or admin loads them once.</p>
        ) : (
        <div className="mt-4 flex justify-center gap-2">
          <Button onClick={() => void seed()} disabled={seeding}>
            {seeding && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Load the standard due dates
          </Button>
          <Button variant="outline" onClick={() => setEditing("new")}>
            Add one myself
          </Button>
        </div>
        )}
        <EditTypeDialog type={null} open={editing === "new"} onClose={() => setEditing(null)} onSaved={reload} />
      </div>
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a filing…" className="h-9 pl-8" />
        </div>
        <span className="hidden text-xs text-muted-foreground md:inline">One task per client and period, about 40 days ahead, due a few days before the legal date.</span>
        {canManage && newDefaults.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto h-8 gap-1.5 border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400"
            disabled={seeding}
            title={newDefaults.map((d) => d.name).join(", ")}
            onClick={() => void seed(newDefaults.map((d) => d.code))}
          >
            {seeding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {(() => {
              // Short names, once each (ITC-04 comes in two versions).
              const names = [...new Set(newDefaults.map((d) => d.name.split(" (")[0]))];
              return names.length <= 3
                ? `Add new standard filing${newDefaults.length === 1 ? "" : "s"}: ${names.join(", ")}`
                : `Add ${newDefaults.length} new standard filings`;
            })()}
          </Button>
        )}
        {canManage && (
          <Button variant="outline" size="sm" className={cn("h-8 gap-1.5", newDefaults.length === 0 && "ml-auto")} onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> New filing type
          </Button>
        )}
      </div>

      {teams.map((team) => {
        const list = shown.filter((t) => (t.team || OTHER_TEAM) === team);
        const clients = list.reduce((n, t) => n + (t.clients ?? 0), 0);
        const isClosed = closed.has(team) && !query;
        return (
          <section key={team} className="space-y-1.5">
            <button type="button" onClick={() => toggleTeam(team)} className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground">
              {isClosed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {team}
              <span className="font-normal normal-case tracking-normal">
                · {list.length} filing{list.length === 1 ? "" : "s"} · {clients} client{clients === 1 ? "" : "s"}
              </span>
            </button>
            {!isClosed && (
              <div className="divide-y rounded-lg border bg-card">
                {list.map((t) => {
                  const next = nextOccurrences(t.rule, today, 1)[0];
                  const due = next ? dueOf(t, next.key, next.due) : null;
                  const days = due ? daysFrom(today, due.due) : 0;
                  const target = due ? targetDate(due.due, t.target_days_before, today) : null;
                  const n = t.clients ?? 0;
                  return (
                    <div key={t.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5", !t.active && "opacity-55")}>
                      <div className="min-w-[220px] flex-1">
                        <div className="text-sm font-medium">{t.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {frequencyLabel(t.rule)} · due {describeRule(t.rule)}
                          {t.notes ? ` · ${t.notes}` : ""}
                        </div>
                      </div>
                      <div className="w-52 text-xs">
                        {next && due ? (
                          <>
                            <div className="flex items-center gap-1.5 font-medium">
                              Due {formatDue(due.due)} <WhenChip days={days} />
                            </div>
                            <div className="text-muted-foreground">
                              for {next.label}
                              {due.extended && <span className="text-amber-600"> · extended</span>}
                            </div>
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </div>
                      <div className="w-32 text-xs">
                        {target && <div>Task due {formatDue(target).replace(/ \d{4}$/, "")}</div>}
                        <div className="text-muted-foreground">
                          {t.target_days_before} day{t.target_days_before === 1 ? "" : "s"} earlier
                        </div>
                      </div>
                      <div className="w-28">
                        {n === 0 ? (
                          <span className="text-xs text-muted-foreground">No clients</span>
                        ) : (
                          <button type="button" onClick={() => onShowClients(t.id)} className="text-left text-xs font-medium hover:underline" title="See the clients">
                            {n} client{n === 1 ? "" : "s"}
                          </button>
                        )}
                      </div>
                      <Switch
                        checked={t.active}
                        disabled={!canManage}
                        onCheckedChange={(v) => void setActive(t, Boolean(v))}
                        aria-label={t.active ? "Turn off" : "Turn on"}
                        title={canManage ? (t.active ? "On: makes tasks" : "Off: no new tasks") : "Only an owner or admin switches a filing on or off"}
                      />
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0" aria-label={`Actions for ${t.name}`}>
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          }
                        />
                        <DropdownMenuContent align="end" className="w-48 text-xs">
                          <DropdownMenuItem onClick={() => onAddClients(t.id)}>
                            <UserPlus className="mr-2 h-3.5 w-3.5" /> Add clients
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => onShowClients(t.id)}>
                            <Users className="mr-2 h-3.5 w-3.5" /> See clients
                          </DropdownMenuItem>
                          {canManage && <DropdownMenuSeparator />}
                          {canManage && (
                          <DropdownMenuItem onClick={() => setEditing(t)}>
                            <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
                          </DropdownMenuItem>
                          )}
                          {canManage && (
                          <DropdownMenuItem onClick={() => setExtending(t)}>
                            <CalendarClock className="mr-2 h-3.5 w-3.5" /> Extend a date…
                          </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
      {!teams.length && <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No filing matches.</div>}

      <EditTypeDialog type={editing === "new" ? null : editing} open={editing !== null} onClose={() => setEditing(null)} onSaved={reload} />
      <ExtendDialog type={extending} onClose={() => setExtending(null)} onSaved={reload} />
    </div>
  );
}

// ── Clients ─────────────────────────────────────────────────────────────────
function ClientsSection({
  types,
  members,
  typeFilter,
  setTypeFilter,
  onChanged,
  onSetup,
}: {
  types: ComplianceType[];
  members: { user_id: string; full_name: string | null }[];
  typeFilter: string;
  setTypeFilter: (v: string) => void;
  onChanged: () => void;
  onSetup: () => void;
}) {
  const [rows, setRows] = useState<ClientFiling[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [team, setTeam] = useState("");
  const [mode, setMode] = useState<"list" | "grid">("list");
  const nameOf = useMemo(() => new Map(members.map((m) => [m.user_id, m.full_name || "Unnamed"])), [members]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api<{ rows: ClientFiling[] }>("/api/compliance/clients");
      setRows(d.rows);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't load the clients");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const changed = () => {
    void load();
    onChanged();
  };

  const patch = async (r: ClientFiling, body: Record<string, unknown>, done: string) => {
    try {
      await api(`/api/compliance/clients/${r.id}`, { method: "PATCH", body: JSON.stringify(body) });
      toast.success(done);
      changed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't change it");
    }
  };

  const remove = async (r: ClientFiling) => {
    if (!window.confirm(`Remove ${r.type?.name ?? "this filing"} from ${r.contact?.name ?? "this client"}? Tasks already made stay.`)) return;
    try {
      await api(`/api/compliance/clients/${r.id}`, { method: "DELETE" });
      toast.success("Removed");
      changed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't remove it");
    }
  };

  const teams = useMemo(() => teamOrder(types.map((t) => t.team)), [types]);
  const gridTeam = team || teams[0] || "";

  // One line per client, with their filings.
  const clients = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = rows.filter(
      (r) =>
        (!typeFilter || r.compliance_type_id === typeFilter) &&
        (!team || (r.type?.team || OTHER_TEAM) === team) &&
        (!q || [r.contact?.name, r.contact?.phone].some((v) => v?.toLowerCase().includes(q))),
    );
    const by = new Map<string, { contact: ClientFiling["contact"]; filings: ClientFiling[] }>();
    for (const r of list) {
      if (!by.has(r.contact_id)) by.set(r.contact_id, { contact: r.contact, filings: [] });
      by.get(r.contact_id)!.filings.push(r);
    }
    return [...by.values()].sort((a, b) => (a.contact?.name ?? "").localeCompare(b.contact?.name ?? ""));
  }, [rows, query, typeFilter, team]);

  const who = (r: ClientFiling) => {
    if (r.assignee_id) return r.assignee?.full_name || nameOf.get(r.assignee_id) || "Someone";
    const h = r.contact?.handled_by;
    return h ? `${nameOf.get(h) ?? "Handled by"} (Handled by)` : "Whoever added it";
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-lg bg-muted p-0.5 text-xs font-medium" role="group" aria-label="Layout">
          {(
            [
              ["list", "List"],
              ["grid", "Grid"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
              className={cn("rounded-md px-2.5 py-1 transition-all", mode === value ? "bg-background font-semibold text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search client…" className="h-9 pl-8" />
        </div>
        {mode === "list" && (
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={SELECT_CLASS} aria-label="Filing">
          <option value="">All filings</option>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        )}
        <select value={mode === "grid" ? gridTeam : team} onChange={(e) => setTeam(e.target.value)} className={SELECT_CLASS} aria-label="Team">
          {mode === "list" && <option value="">All teams</option>}
          {teams.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <span className="text-xs text-muted-foreground">
          {clients.length} client{clients.length === 1 ? "" : "s"}
        </span>
      </div>

      {mode === "grid" ? (
        <ClientGrid types={types} rows={rows} team={gridTeam} query={query} onChanged={changed} />
      ) : loading && !rows.length ? (
        <ListSkeleton rows={4} label="Loading the clients" />
      ) : !clients.length ? (
        rows.length ? (
          <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No clients match.</div>
        ) : (
          <div className="mx-auto max-w-md rounded-xl border border-dashed p-6 text-center text-sm">
            <Users className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50" />
            <p className="font-medium">This list shows which clients file what, and who does them.</p>
            <p className="mt-1 text-muted-foreground">No client is set up yet. Pick clients and their filings, or upload your client spreadsheet.</p>
            <Button size="sm" className="mt-4" onClick={onSetup} disabled={!types.length}>
              Set up clients
            </Button>
          </div>
        )
      ) : (
        <div className="divide-y rounded-lg border bg-card">
          {clients.map(({ contact, filings }) => (
            <div key={contact?.id ?? filings[0].contact_id} className="flex flex-wrap gap-x-6 gap-y-1 px-3 py-2.5">
              <div className="w-56 min-w-0">
                <a href={`/contacts?search=${encodeURIComponent(contact?.name ?? "")}`} className="block truncate text-sm font-medium hover:underline">
                  {contact?.name || "Client"}
                </a>
                <div className="text-xs text-muted-foreground">{contact?.phone}</div>
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                {filings.map((r) => (
                  <div key={r.id} className={cn("flex items-center gap-2 text-xs", !r.active && "opacity-55")}>
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{r.type?.name ?? "Filing"}</span>
                      {r.gstin && <span className="text-primary" title={`GSTIN ${r.gstin}`}> · {registrationLabel(r.gstin, r.business_name)}</span>}
                      <span className="text-muted-foreground"> · {who(r)}</span>
                      {!r.active && <span className="text-muted-foreground"> · paused</span>}
                      {r.starts_on > todayIST() && <span className="text-muted-foreground"> · from {formatDue(r.starts_on)}</span>}
                    </span>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button variant="ghost" size="sm" className="h-6 w-6 p-0" aria-label={`Actions for ${r.type?.name ?? "filing"}`}>
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </Button>
                        }
                      />
                      <DropdownMenuContent align="end" className="w-52 text-xs">
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger>
                            <UserRoundCog className="mr-2 h-3.5 w-3.5" /> Who does it
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className="max-h-72 w-52 overflow-y-auto text-xs">
                            <DropdownMenuItem onClick={() => void patch(r, { assignee_id: null }, "Now goes to the Handled by person")}>The client&apos;s Handled by person</DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {members.map((m) => (
                              <DropdownMenuItem key={m.user_id} onClick={() => void patch(r, { assignee_id: m.user_id }, `Now goes to ${m.full_name || "them"}`)}>
                                {m.full_name || "Unnamed"}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuItem onClick={() => void patch(r, { active: !r.active }, r.active ? "Paused: no new tasks" : "Resumed")}>{r.active ? "Pause" : "Resume"}</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => void remove(r)} className="text-destructive">
                          <Trash2 className="mr-2 h-3.5 w-3.5" /> Remove
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

    </div>
  );
}
