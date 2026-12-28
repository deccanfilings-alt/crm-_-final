"use client";

// One filing, one period ("GSTR-3B · Nov 2026"): every client in four
// columns, Not started -> Documents in -> In progress -> Filed. Buttons
// move a client along; Filed asks for the date and, if you have it, the
// ARN. Docs-in, filed date and ARN need migration 107; before that,
// Filed just marks the task Done. GET /api/compliance/board.

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, FileCheck2, Inbox, Loader2, Play, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { TaskSheet } from "@/components/tasks/task-sheet";
import { patchTask } from "@/components/tasks/task-quick";
import type { ActionItem } from "@/components/tasks/types";
import { todayIST } from "@/lib/dates";
import { formatDue } from "@/lib/compliance/schedule";
import { cn } from "@/lib/utils";
import { registrationLabel } from "@/lib/compliance/gstin";
import { api } from "./shared";
import { useAuth } from "@/hooks/use-auth";

type BoardTask = ActionItem & { docs_received_on?: string | null; filed_on?: string | null; arn?: string | null };
interface BoardRow {
  key?: string;
  contact_id: string;
  /** Migration 109: '' / missing = the client's main registration. */
  gstin?: string;
  contact: { id: string; name: string | null; phone?: string | null } | null;
  link: { id: string; active: boolean; starts_on: string; business_name?: string | null; assignee?: { full_name: string | null } | null } | null;
  task: BoardTask | null;
}
interface Board {
  ready: boolean;
  board_ready: boolean;
  rows: BoardRow[];
}

type Col = "none" | "todo" | "docs" | "doing" | "filed";
const COLS: { key: Exclude<Col, "none">; label: string }[] = [
  { key: "todo", label: "Not started" },
  { key: "docs", label: "Documents in" },
  { key: "doing", label: "In progress" },
  { key: "filed", label: "Filed" },
];

/** "Ravi Kumar · Sri Sai Traders" for a client's other business. */
function rowName(r: BoardRow): string {
  const reg = registrationLabel(r.gstin, r.link?.business_name);
  return `${r.contact?.name || "Client"}${reg ? ` · ${reg}` : ""}`;
}

function colOf(r: BoardRow): Col {
  const t = r.task;
  if (!t) return "none";
  if (t.status === "completed") return "filed";
  if (t.status === "in_progress" || t.status === "review") return "doing";
  if (t.docs_received_on) return "docs";
  return "todo";
}

export function PeriodBoard({
  open,
  onClose,
  onChanged,
  typeId,
  typeName,
  period,
  periodLabel,
  legalDue,
}: {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
  typeId: string;
  typeName: string;
  period: string;
  periodLabel: string;
  legalDue: string;
}) {
  // Everyone sees the board; owners/admins (or the task's own people) move it along.
  const { user, isOwner, isAdmin } = useAuth();
  const canChange = (t: { assignee_id: string | null; agent_id: string }) =>
    isOwner || isAdmin || t.assignee_id === user?.id || t.agent_id === user?.id;
  const today = todayIST();
  const [board, setBoard] = useState<Board | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [filing, setFiling] = useState<BoardRow | null>(null);
  const [openTask, setOpenTask] = useState<ActionItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setBoard(await api<Board>(`/api/compliance/board?type_id=${typeId}&period=${encodeURIComponent(period)}`));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't load the board");
    } finally {
      setLoading(false);
    }
  }, [typeId, period]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const byCol = useMemo(() => {
    const m = new Map<Col, BoardRow[]>();
    for (const r of board?.rows ?? []) {
      const c = colOf(r);
      if (!m.has(c)) m.set(c, []);
      m.get(c)!.push(r);
    }
    for (const list of m.values()) list.sort((a, b) => rowName(a).localeCompare(rowName(b)));
    return m;
  }, [board]);

  const total = (board?.rows ?? []).filter((r) => r.task).length;
  const filed = byCol.get("filed")?.length ?? 0;

  const move = async (r: BoardRow, body: Record<string, unknown>, done: string) => {
    if (!r.task) return;
    setBusy(r.task.id);
    try {
      await patchTask(r.task.id, body);
      toast.success(done);
      await load();
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't change it");
    } finally {
      setBusy(null);
    }
  };

  const boardReady = Boolean(board?.board_ready);

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-5xl data-[side=right]:sm:max-w-5xl">
        <SheetHeader>
          <SheetTitle>
            {typeName} · {periodLabel}
          </SheetTitle>
          <SheetDescription>
            Legal due {formatDue(legalDue)} · {filed} of {total} filed
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 px-4 pb-6">
          <div className="flex items-center gap-2">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${total ? Math.round((filed / total) * 100) : 0}%` }} />
            </div>
            <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => void load()} disabled={loading} aria-label="Refresh">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            </Button>
          </div>
          {board && !boardReady && (
            <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
              &quot;Documents in&quot;, the filed date and the ARN switch on after one database update (migration 107). Until then, Filed marks the task done.
            </p>
          )}

          {(byCol.get("none")?.length ?? 0) > 0 && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
              <strong>No task yet for:</strong> {byCol.get("none")!.map(rowName).join(", ")}. Press <em>Make tasks now</em>, or check the client&apos;s start date and person.
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-4">
            {COLS.filter((c) => c.key !== "docs" || boardReady).map((c) => {
              const list = byCol.get(c.key) ?? [];
              return (
                <section key={c.key} className="flex min-h-[120px] flex-col gap-2 rounded-lg bg-muted/40 p-2">
                  <h3 className={cn("px-1 text-xs font-semibold uppercase tracking-wider", c.key === "filed" ? "text-emerald-600" : "text-muted-foreground")}>
                    {c.label} ({list.length})
                  </h3>
                  {list.map((r) => {
                    const t = r.task!;
                    const filedOn = t.filed_on ?? t.completed_at?.slice(0, 10) ?? null;
                    const late = c.key === "filed" ? Boolean(filedOn && filedOn > (t.legal_due_date ?? legalDue)) : (t.legal_due_date ?? legalDue) < today;
                    return (
                      <div key={t.id} className="space-y-1.5 rounded-md border bg-card p-2 text-xs shadow-xs">
                        <button type="button" onClick={() => setOpenTask(t)} className="block w-full text-left">
                          <div className="truncate text-sm font-medium" title={r.gstin ? `GSTIN ${r.gstin}` : undefined}>
                            {rowName(r)}
                          </div>
                          <div className="truncate text-muted-foreground">{t.assignee?.full_name || r.link?.assignee?.full_name || "—"}</div>
                        </button>
                        {c.key === "filed" ? (
                          <div className={late ? "text-destructive" : "text-emerald-600"}>
                            Filed {filedOn ? formatDue(filedOn) : ""}
                            {late ? " (late)" : ""}
                            {t.arn && <div className="truncate font-mono text-[10px] text-muted-foreground">ARN {t.arn}</div>}
                          </div>
                        ) : (
                          <div className={late ? "font-medium text-destructive" : "text-muted-foreground"}>
                            {late ? "Past the legal date" : `Finish by ${formatDue(t.target_date)}`}
                            {t.docs_received_on && c.key !== "todo" && <span className="text-muted-foreground"> · docs {formatDue(t.docs_received_on).replace(/ \d{4}$/, "")}</span>}
                          </div>
                        )}
                        {canChange(t) && (
                        <div className="flex flex-wrap gap-1">
                          {c.key === "todo" && boardReady && (
                            <Button size="sm" variant="outline" className="h-6 gap-1 px-1.5 text-[11px]" disabled={busy === t.id} onClick={() => void move(r, { docs_received_on: today }, "Documents in")}>
                              <Inbox className="h-3 w-3" /> Docs in
                            </Button>
                          )}
                          {(c.key === "todo" || c.key === "docs") && (
                            <Button size="sm" variant="outline" className="h-6 gap-1 px-1.5 text-[11px]" disabled={busy === t.id} onClick={() => void move(r, { status: "in_progress" }, "Started")}>
                              <Play className="h-3 w-3" /> Start
                            </Button>
                          )}
                          {c.key !== "filed" && (
                            <Button size="sm" className="h-6 gap-1 bg-emerald-600 px-1.5 text-[11px] text-white hover:bg-emerald-700" disabled={busy === t.id} onClick={() => setFiling(r)}>
                              <FileCheck2 className="h-3 w-3" /> Filed
                            </Button>
                          )}
                          {c.key === "filed" && (
                            <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]" disabled={busy === t.id} onClick={() => setFiling(r)}>
                              Edit
                            </Button>
                          )}
                        </div>
                        )}
                      </div>
                    );
                  })}
                </section>
              );
            })}
          </div>
        </div>

        <FiledDialog
          key={filing?.task?.id ?? "none"}
          row={filing}
          boardReady={boardReady}
          today={today}
          onClose={() => setFiling(null)}
          onSave={(date, arn) => {
            const r = filing;
            setFiling(null);
            if (r) void move(r, boardReady ? { status: "completed", filed_on: date, arn: arn || null } : { status: "completed" }, "Marked filed");
          }}
        />
        <TaskSheet
          task={openTask}
          open={openTask !== null}
          onOpenChange={(o) => {
            if (!o) {
              setOpenTask(null);
              void load();
            }
          }}
          onUpdate={() => onChanged()}
          onDelete={() => void load()}
        />
      </SheetContent>
    </Sheet>
  );
}

function FiledDialog({
  row,
  boardReady,
  today,
  onClose,
  onSave,
}: {
  row: BoardRow | null;
  boardReady: boolean;
  today: string;
  onClose: () => void;
  onSave: (date: string, arn: string) => void;
}) {
  // Fresh for each client (the parent keys this dialog by task).
  const [date, setDate] = useState(row?.task?.filed_on ?? today);
  const [arn, setArn] = useState(row?.task?.arn ?? "");
  return (
    <Dialog open={row !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Filed for {row?.contact?.name || "this client"}</DialogTitle>
        </DialogHeader>
        {boardReady ? (
          <div className="space-y-3 py-1">
            <div className="space-y-1">
              <Label className="text-xs">Filed on</Label>
              <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className="h-9" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">ARN / acknowledgement number (optional)</Label>
              <Input value={arn} maxLength={60} onChange={(e) => setArn(e.target.value)} placeholder="e.g. AA361224012345X" className="h-9 font-mono" />
            </div>
          </div>
        ) : (
          <p className="py-1 text-sm text-muted-foreground">This marks the task done.</p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Back
          </Button>
          <Button className="gap-1 bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => onSave(date, arn.trim())} disabled={boardReady && !date}>
            <CheckCircle2 className="h-4 w-4" /> Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
