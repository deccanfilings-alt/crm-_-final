"use client";

// The task panel (opens from every task list). docs/work-assignment.md, "Task panel".
// Changes save as you make them: buttons, menus and ticks at once; text when
// you leave the box (or press Enter in the title). A new due date waits for
// its reason (DueReasonFields) and a "Save date" click. Parts:
//   task-sheet-checklist.tsx  checklist with progress
//   task-sheet-client.tsx     the client picker
//   task-sheet-comments.tsx   comments and files
//   task-sheet-activity.tsx   the activity list

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, Ban, Briefcase, Check, CheckCircle2, ChevronDown, ChevronRight, Clock, Loader2, Repeat, RotateCcw, Scale, Trash2, User2 } from "lucide-react";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { NewJobDialog } from "@/components/jobs/new-job-dialog";
import { DueReasonFields, dueReasonProblem, type DueReasonValue } from "@/components/due-reason-fields";
import { useCan } from "@/hooks/use-can";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { formatDateOnlyIST, todayIST } from "@/lib/dates";
import { needsDueReason } from "@/lib/due-change";
import { daysBetween } from "@/lib/tasks/my-day";
import type { ActionItem, ActionItemEvent } from "./types";
import { TaskActivity } from "./task-sheet-activity";
import { TaskChecklist, type ChecklistItem } from "./task-sheet-checklist";
import { ClientPicker, type PickedClient } from "./task-sheet-client";
import { TaskComments } from "./task-sheet-comments";

interface TaskSheetProps {
  task: ActionItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdate: (task: ActionItem) => void;
  onDelete: (id: string) => void;
}

interface Member {
  user_id: string;
  full_name: string | null;
  email?: string | null;
  role?: string;
  account_role?: string;
}

type SaveState = "idle" | "saving" | "saved";

const STATUSES: { value: ActionItem["status"]; label: string }[] = [
  { value: "todo", label: "To do" },
  { value: "in_progress", label: "In progress" },
  { value: "review", label: "Review" },
  { value: "completed", label: "Done" },
];

function timeOf(dueAt: string | null | undefined): string {
  if (!dueAt) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(dueAt));
  } catch {
    return "";
  }
}

function dueAtFor(date: string | undefined, time: string): string | null {
  return date && time.trim() ? new Date(`${date}T${time.trim()}:00+05:30`).toISOString() : null;
}

/** A label and its value, side by side. */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_1fr] items-center gap-2 py-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function TaskSheet({ task, open, onOpenChange, onUpdate, onDelete }: TaskSheetProps) {
  const { isOwner, isAdmin, user } = useAuth();
  const canCreateJobs = useCan("send-messages"); // Team Member and up
  const today = todayIST();

  // What's on screen, and what the server last confirmed.
  const [form, setForm] = useState<Partial<ActionItem>>({});
  const saved = useRef<Partial<ActionItem>>({});
  const [dueTime, setDueTime] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [dueReason, setDueReason] = useState<DueReasonValue>({ reason: "", note: "" });

  const [members, setMembers] = useState<Member[]>([]);
  const [client, setClient] = useState<PickedClient | null>(null);
  const [job, setJob] = useState<{ id: string; service_name: string | null } | null>(null);
  const [events, setEvents] = useState<ActionItemEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);

  const [moreOpen, setMoreOpen] = useState(false);
  const [repeatFrequency, setRepeatFrequency] = useState("monthly");
  const [repeatLeadDays, setRepeatLeadDays] = useState(3);
  const [repeatSaving, setRepeatSaving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [makeJobOpen, setMakeJobOpen] = useState(false);

  const isCreator = Boolean(user && task && task.agent_id === user.id);
  const isAssignee = Boolean(user && task && task.assignee_id === user.id);
  const canManageAll = Boolean(isOwner || isAdmin || isCreator);
  const readOnly = isAssignee && !canManageAll; // the person doing it: status, notes, checklist, time
  // Someone else's task (everyone may look since 14 Dec 2026): look, don't touch.
  const viewOnly = Boolean(task) && !isCreator && !isAssignee && !isOwner && !isAdmin;

  // A fresh copy whenever a task is opened (not on every update from the
  // parent, so typing isn't wiped by a save elsewhere on the panel).
  const taskId = task?.id;
  useEffect(() => {
    if (!task || !open) return;
    const start = { ...task, subtasks: task.subtasks || [] };
    saved.current = start;
    setForm(start);
    setDueTime(timeOf(task.due_at));
    setDueReason({ reason: "", note: "" });
    setSaveState("idle");
    setCancelling(false);
    setCancelReason("");
    setMoreOpen(false);
    setClient(task.contact ? { id: task.contact.id, name: task.contact.name } : null);
    setJob(task.job ?? (task.job_id ? { id: task.job_id, service_name: null } : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, open]);

  // Details from the server: client, job and the activity.
  const loadDetails = useCallback(async (id: string) => {
    setLoadingEvents(true);
    try {
      const res = await fetch(`/api/action-items/${id}`);
      if (!res.ok) return;
      const data = await res.json();
      setEvents(Array.isArray(data.events) ? data.events : []);
      if (data.contact) setClient({ id: data.contact.id, name: data.contact.name, phone: data.contact.phone ?? null });
      if (data.job) setJob({ id: data.job.id, service_name: data.job.service_name });
    } catch {
      /* keep what we have */
    } finally {
      setLoadingEvents(false);
    }
  }, []);

  useEffect(() => {
    if (open && taskId) void loadDetails(taskId);
    else setEvents([]);
  }, [open, taskId, loadDetails]);

  useEffect(() => {
    if (!open || !(isOwner || isAdmin)) return;
    fetch("/api/account/members")
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((d: { members?: Member[] }) => setMembers(d.members ?? []))
      .catch(() => {});
  }, [open, isOwner, isAdmin]);

  /** Save some fields now. Returns false (and puts them back) if it fails. */
  const save = useCallback(
    async (patch: Record<string, unknown>, done?: string): Promise<boolean> => {
      if (!task) return false;
      setSaveState("saving");
      try {
        const res = await fetch(`/api/action-items/${task.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) throw new Error(body?.error || "Couldn't save");
        const updated = (body ?? {}) as Partial<ActionItem>;
        const keys = [...Object.keys(patch), "status", "completed_at", "due_at", "target_date"].filter((k) => k in updated) as (keyof ActionItem)[];
        const changed: Partial<ActionItem> = {};
        for (const k of keys) (changed as Record<string, unknown>)[k] = updated[k];
        saved.current = { ...saved.current, ...changed };
        setForm((prev) => ({ ...prev, ...changed }));
        onUpdate({ ...task, ...saved.current, contact: task.contact, job: task.job } as ActionItem);
        setSaveState("saved");
        if (done) toast.success(done);
        if (patch.status === "completed" && updated.status === "review") toast.info("Sent for review");
        void loadDetails(task.id);
        return true;
      } catch (e) {
        // Put the fields back as they were.
        const back: Partial<ActionItem> = {};
        for (const k of Object.keys(patch)) (back as Record<string, unknown>)[k] = (saved.current as Record<string, unknown>)[k];
        setForm((prev) => ({ ...prev, ...back }));
        setSaveState("idle");
        toast.error(e instanceof Error ? e.message : "Couldn't save");
        return false;
      }
    },
    [task, onUpdate, loadDetails],
  );

  /** Save one field if it differs from what's saved. */
  const saveIfChanged = (field: keyof ActionItem, value: unknown) => {
    if ((saved.current[field] ?? null) === (value ?? null)) return;
    void save({ [field]: value });
  };

  const jobFromTask = useMemo(
    () =>
      task
        ? {
            taskId: task.id,
            title: task.title ?? "",
            contact: form.contact_id ? { id: form.contact_id, name: client?.name ?? null, phone: client?.phone ?? null } : null,
            assigneeId: task.assignee_id ?? null,
          }
        : null,
    [task, form.contact_id, client],
  );

  if (!task) return null;

  const status = form.status ?? "todo";
  const closed = status === "completed" || status === "cancelled";
  const dateDirty = Boolean(form.target_date && form.target_date !== saved.current.target_date);
  const dueNeedsReason = dateDirty && needsDueReason(saved.current.target_date as string, form.target_date);
  const lateBy = !closed && form.target_date && form.target_date < today ? daysBetween(form.target_date, today) : 0;
  const showReview = status === "review" || Boolean(form.requires_review);

  const saveDate = async () => {
    if (dueNeedsReason) {
      const problem = dueReasonProblem(dueReason);
      if (problem) return toast.error(problem);
    }
    const ok = await save(
      {
        target_date: form.target_date,
        due_at: dueAtFor(form.target_date, dueTime),
        ...(dueNeedsReason ? { due_reason: dueReason.reason, due_note: dueReason.note.trim() || null } : {}),
      },
      `Moved to ${formatDateOnlyIST(form.target_date as string)}`,
    );
    if (ok) setDueReason({ reason: "", note: "" });
  };

  const undoDate = () => {
    setForm((prev) => ({ ...prev, target_date: saved.current.target_date }));
    setDueTime(timeOf(saved.current.due_at));
    setDueReason({ reason: "", note: "" });
  };

  const saveTime = () => {
    if (dateDirty) return; // goes with "Save date"
    const next = dueAtFor(form.target_date, dueTime);
    if ((saved.current.due_at ?? null) === next) return;
    void save({ due_at: next });
  };

  const setupRepeat = async () => {
    setRepeatSaving(true);
    try {
      const res = await fetch("/api/task-recurrences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title || task.title,
          description: form.description || null,
          assignee_id: form.assignee_id || user?.id,
          priority: form.priority || "normal", // the API turns this into the rule's "medium"
          contact_id: form.contact_id || null,
          frequency: repeatFrequency,
          lead_days: repeatLeadDays,
          next_due_date: form.target_date,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || "Couldn't set up the repeat");
      }
      toast.success(`Repeats ${repeatFrequency}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't set up the repeat");
    } finally {
      setRepeatSaving(false);
    }
  };

  const cancelTask = async () => {
    if (!cancelReason.trim()) return toast.error("Say why it's cancelled");
    const ok = await save({ status: "cancelled", cancel_reason: cancelReason.trim() }, "Task cancelled");
    if (ok) {
      setForm((prev) => ({ ...prev, cancel_reason: cancelReason.trim() }));
      setCancelling(false);
    }
  };

  const deleteTask = async () => {
    // A compliance task is cancelled instead (the server keeps it so the
    // nightly run doesn't make it again).
    const compliance = Boolean((task as { compliance_type_id?: string | null }).compliance_type_id);
    const question = compliance
      ? "Remove this compliance task? It's kept as cancelled, so the calendar doesn't make it again."
      : "Delete this task for good? Cancelling keeps a record; deleting doesn't.";
    if (!confirm(question)) return;
    try {
      const res = await fetch(`/api/action-items/${task.id}`, { method: "DELETE" });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || "Couldn't delete the task");
      }
      const done = (await res.json().catch(() => ({}))) as { cancelled?: boolean };
      onDelete(task.id);
      toast.success(done.cancelled ? "Task cancelled (compliance tasks are kept)" : "Task deleted");
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't delete the task");
    }
  };

  const assignable = members.filter((m) => m.user_id !== user?.id && (isOwner || (m.account_role ?? m.role) !== "owner"));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto p-0 sm:max-w-lg">
        {viewOnly && (
          <p className="border-b bg-muted/60 px-4 py-2 text-xs text-muted-foreground sm:px-5">
            View only: this is {task.assignee?.full_name ? `${task.assignee.full_name}'s` : "someone else's"} task. Only they, the person who gave it, or an admin can change it.
          </p>
        )}
        <fieldset disabled={viewOnly} className="contents">
        {/* ── Header ── */}
        <SheetHeader className="space-y-2 border-b px-4 pb-3 pt-4 sm:px-5">
          <div className="flex items-center gap-2 pr-8 text-xs text-muted-foreground">
            <SheetTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Task</SheetTitle>
            <span aria-live="polite" className="ml-auto flex items-center gap-1">
              {saveState === "saving" && (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" /> Saving…
                </>
              )}
              {saveState === "saved" && (
                <>
                  <Check className="h-3 w-3 text-emerald-600" /> Saved
                </>
              )}
            </span>
          </div>
          <SheetDescription className="sr-only">Changes save as you make them.</SheetDescription>
          <Input
            value={form.title || ""}
            disabled={readOnly}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            onBlur={() => form.title?.trim() && saveIfChanged("title", form.title.trim())}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            aria-label="Title"
            className="h-auto border-transparent bg-transparent px-1 py-1 text-lg font-semibold shadow-none hover:border-border focus-visible:border-border disabled:opacity-100"
          />

          {/* Status */}
          {status === "cancelled" ? (
            <div className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs">
              <Ban className="h-3.5 w-3.5 shrink-0 text-destructive" />
              <span className="min-w-0 flex-1">
                <strong className="text-destructive">Cancelled.</strong> {form.cancel_reason || task.cancel_reason || ""}
              </span>
              {canManageAll && (
                <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => void save({ status: "todo" }, "Reopened")}>
                  <RotateCcw className="h-3 w-3" /> Reopen
                </Button>
              )}
            </div>
          ) : (
            <div className="inline-flex w-fit flex-wrap rounded-lg bg-muted p-0.5 text-xs font-medium" role="group" aria-label="Status">
              {STATUSES.filter((s) => s.value !== "review" || showReview).map((s) => (
                <button
                  key={s.value}
                  type="button"
                  aria-pressed={status === s.value}
                  onClick={() => status !== s.value && void save({ status: s.value })}
                  className={cn(
                    "flex items-center gap-1 rounded-md px-2.5 py-1 transition-all",
                    status === s.value
                      ? s.value === "completed"
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "bg-background font-semibold text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {s.value === "completed" && <Check className="h-3 w-3" />}
                  {s.label}
                </button>
              ))}
            </div>
          )}

          {/* Dates and priority */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Input
              type="date"
              value={form.target_date || ""}
              disabled={readOnly || closed}
              onChange={(e) => setForm({ ...form, target_date: e.target.value })}
              className="h-8 w-[140px] text-xs"
              aria-label="Due date"
            />
            <Input
              type="time"
              value={dueTime}
              disabled={readOnly || closed}
              onChange={(e) => setDueTime(e.target.value)}
              onBlur={saveTime}
              className="h-8 w-[104px] text-xs"
              aria-label="Due time (IST)"
              title="Due time (IST), optional"
            />
            <Select
              value={form.priority || "normal"}
              disabled={readOnly}
              onValueChange={(v) => v && v !== form.priority && void save({ priority: v })}
              items={{ low: "Low", normal: "Normal", high: "High", urgent: "Urgent" }}
            >
              <SelectTrigger className="h-8 w-[110px] text-xs" aria-label="Priority">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="low">Low</SelectItem>
                <SelectItem value="normal">Normal</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="urgent">Urgent</SelectItem>
              </SelectContent>
            </Select>
            {lateBy > 0 && !dateDirty && (
              <span className="rounded-full bg-destructive/15 px-2 py-0.5 font-medium text-destructive">
                {lateBy} day{lateBy === 1 ? "" : "s"} late
              </span>
            )}
            {task.legal_due_date && (
              <span
                className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium", task.legal_due_date <= today ? "bg-destructive/15 text-destructive" : "bg-amber-500/10 text-amber-700 dark:text-amber-400")}
                title="Legal due date (compliance calendar)"
              >
                <Scale className="h-3 w-3" /> Legal due {formatDateOnlyIST(task.legal_due_date)}
              </span>
            )}
          </div>

          {dateDirty && (
            <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-2.5">
              {dueNeedsReason && (
                <DueReasonFields from={saved.current.target_date as string} to={form.target_date || null} value={dueReason} onChange={setDueReason} disabled={saveState === "saving"} />
              )}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={undoDate}>
                  Keep {formatDateOnlyIST(saved.current.target_date as string)}
                </Button>
                <Button size="sm" className="h-7 text-xs" onClick={() => void saveDate()} disabled={saveState === "saving"}>
                  Save new date
                </Button>
              </div>
            </div>
          )}
        </SheetHeader>

        <div className="space-y-5 px-4 py-4 sm:px-5">
          {/* Review */}
          {status === "review" && (
            <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
                <Clock className="h-4 w-4" /> Waiting for review
              </div>
              <p className="text-muted-foreground">The work is finished and needs a sign-off.</p>
              {canManageAll && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" className="h-7 gap-1 bg-emerald-600 text-xs text-white hover:bg-emerald-700" onClick={() => void save({ status: "completed" }, "Approved")}>
                    <CheckCircle2 className="h-3 w-3" /> Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 border-amber-500/40 text-xs text-amber-700 hover:bg-amber-500/10 dark:text-amber-400"
                    onClick={() => void save({ status: "in_progress" }, "Sent back: add what needs changing as a comment")}
                  >
                    Send back
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Details */}
          <section className="divide-y divide-border/50 rounded-lg border px-3 py-1">
            <Field label="Doing it">
              {(isOwner || isAdmin) && !readOnly ? (
                <Select
                  value={form.assignee_id || user?.id || ""}
                  onValueChange={(v) => v && v !== form.assignee_id && void save({ assignee_id: v })}
                  items={{
                    ...(form.assignee_id ? { [form.assignee_id]: task.assignee?.full_name || "Someone" } : {}),
                    ...Object.fromEntries(members.map((m) => [m.user_id, m.full_name || "Unnamed"])),
                    [user?.id || ""]: "Me",
                  }}
                >
                  <SelectTrigger className="h-8 text-sm" aria-label="Doing it">
                    <SelectValue placeholder="Pick a person" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={user?.id || ""}>Me</SelectItem>
                    {form.assignee_id && form.assignee_id !== user?.id && !members.some((m) => m.user_id === form.assignee_id) && (
                      <SelectItem value={form.assignee_id}>{task.assignee?.full_name || "Someone"}</SelectItem>
                    )}
                    {assignable.map((m) => (
                      <SelectItem key={m.user_id} value={m.user_id}>
                        {m.full_name || "Unnamed"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span className="text-sm">{isAssignee ? "Me" : task.assignee?.full_name || "—"}</span>
              )}
            </Field>
            {task.agent?.full_name && task.agent_id !== task.assignee_id && (
              <Field label="Given by">
                <span className="flex items-center gap-1.5 text-sm">
                  <User2 className="h-3.5 w-3.5 text-muted-foreground" /> {isCreator ? "Me" : task.agent.full_name}
                </span>
              </Field>
            )}
            <Field label="Client">
              <ClientPicker
                client={client}
                linked={Boolean(form.contact_id)}
                readOnly={readOnly}
                onChange={(c) => {
                  setClient(c);
                  setForm((prev) => ({ ...prev, contact_id: c?.id ?? null }));
                  void save(c ? { contact_id: c.id } : { contact_id: null, deal_id: null });
                }}
              />
            </Field>
            <Field label="Job">
              {job ? (
                <Link href={`/jobs?job=${job.id}`} className="flex items-center gap-1.5 text-sm font-medium hover:underline">
                  <Briefcase className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span className="truncate">{job.service_name || "Open the job"}</span>
                </Link>
              ) : canCreateJobs && !closed ? (
                <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => setMakeJobOpen(true)} title="For client work not in Jobs yet (office order, or work started before payment)">
                  <Briefcase className="h-3.5 w-3.5" /> Make this a job
                </Button>
              ) : (
                <span className="text-sm text-muted-foreground">None</span>
              )}
            </Field>
            {!readOnly && (
              <Field label="Sign-off">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox checked={Boolean(form.requires_review)} onCheckedChange={(c) => void save({ requires_review: Boolean(c) })} />
                  Needs a review before it counts as done
                </label>
              </Field>
            )}
          </section>

          {/* Notes */}
          <section className="space-y-1.5">
            <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Notes</Label>
            <Textarea
              placeholder="Details, instructions, anything useful…"
              className="min-h-[88px] resize-y text-sm"
              value={form.description || ""}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              onBlur={() => saveIfChanged("description", form.description ?? "")}
            />
          </section>

          <TaskChecklist
            items={(form.subtasks ?? []) as ChecklistItem[]}
            onChange={(next) => {
              setForm((prev) => ({ ...prev, subtasks: next }));
              void save({ subtasks: next });
            }}
          />

          <TaskComments taskId={task.id} onPosted={() => void loadDetails(task.id)} />

          <TaskActivity events={events} loading={loadingEvents} targetDate={saved.current.target_date as string | undefined} />

          {/* More */}
          <section className="rounded-lg border">
            <button type="button" onClick={() => setMoreOpen((o) => !o)} className="flex w-full items-center gap-1.5 px-3 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground">
              {moreOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              More: time and repeat
            </button>
            {moreOpen && (
              <div className="space-y-3 border-t px-3 py-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Estimated hours</Label>
                    <Input
                      type="number"
                      step="0.5"
                      min={0}
                      placeholder="e.g. 2.5"
                      value={form.estimated_hours ?? ""}
                      onChange={(e) => setForm({ ...form, estimated_hours: e.target.value ? parseFloat(e.target.value) : null })}
                      onBlur={() => saveIfChanged("estimated_hours", form.estimated_hours ?? null)}
                      className="h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Time spent (minutes)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={6000}
                      step="1"
                      placeholder="e.g. 45"
                      value={form.time_spent_minutes ?? ""}
                      onChange={(e) => {
                        const n = e.target.value === "" ? null : Math.round(Number(e.target.value));
                        setForm({ ...form, time_spent_minutes: n !== null && Number.isFinite(n) ? Math.min(Math.max(n, 0), 6000) : null });
                      }}
                      onBlur={() => saveIfChanged("time_spent_minutes", form.time_spent_minutes ?? null)}
                      className="h-8 text-sm"
                    />
                  </div>
                </div>
                {!readOnly && (
                  <div className="space-y-2 rounded-md bg-muted/30 p-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-medium">
                      <Repeat className="h-3.5 w-3.5 text-primary" /> Repeat this task automatically
                    </div>
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">Every</Label>
                        <Select value={repeatFrequency} onValueChange={(v) => v && setRepeatFrequency(v)} items={{ weekly: "Week", monthly: "Month", quarterly: "Quarter", yearly: "Year" }}>
                          <SelectTrigger className="h-8 w-[120px] text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="weekly">Week</SelectItem>
                            <SelectItem value="monthly">Month</SelectItem>
                            <SelectItem value="quarterly">Quarter</SelectItem>
                            <SelectItem value="yearly">Year</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">Show it days before</Label>
                        <Input type="number" min={0} max={30} value={repeatLeadDays} onChange={(e) => setRepeatLeadDays(Number(e.target.value) || 0)} className="h-8 w-20 text-xs" />
                      </div>
                      <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => void setupRepeat()} disabled={repeatSaving || !form.target_date}>
                        {repeatSaving && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                        Set up repeat
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">Statutory filings (GST, TDS, ITR…) are better in Tasks → Compliance.</p>
                  </div>
                )}
              </div>
            )}
          </section>

          {cancelling && (
            <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
              <Label className="text-xs font-semibold text-destructive">Why is it cancelled?</Label>
              <Input placeholder="e.g. client withdrew" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} className="h-8 bg-background text-xs" autoFocus />
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setCancelling(false)}>
                  Back
                </Button>
                <Button variant="destructive" size="sm" className="h-7 text-xs" onClick={() => void cancelTask()} disabled={saveState === "saving" || !cancelReason.trim()}>
                  Cancel the task
                </Button>
              </div>
            </div>
          )}
        </div>

        </fieldset>

        {/* ── Footer ── */}
        <div className="sticky bottom-0 flex items-center justify-between gap-2 border-t bg-background px-4 py-3 sm:px-5">
          <div className="flex items-center gap-1">
            {canManageAll && !cancelling && status !== "cancelled" && (
              <Button variant="ghost" size="sm" className="h-8 text-xs text-destructive hover:bg-destructive/10" onClick={() => setCancelling(true)}>
                <Ban className="mr-1 h-3.5 w-3.5" /> Cancel task
              </Button>
            )}
            {canManageAll && (
              <Button variant="ghost" size="sm" className="h-8 text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => void deleteTask()}>
                <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {dateDirty && (
              <span className="flex items-center gap-1 text-xs text-amber-600">
                <AlertTriangle className="h-3.5 w-3.5" /> New date not saved
              </span>
            )}
            <Button size="sm" className="h-8" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </div>
        </div>

        <NewJobDialog
          open={makeJobOpen}
          onOpenChange={setMakeJobOpen}
          members={members.map((m) => ({ user_id: m.user_id, full_name: m.full_name ?? "", email: m.email ?? null }))}
          fromTask={jobFromTask}
          onCreated={(created) => {
            const j = { id: created.id, service_name: created.service_name };
            setJob(j);
            onUpdate({ ...task, ...saved.current, job_id: created.id, job: j } as ActionItem);
          }}
        />
      </SheetContent>
    </Sheet>
  );
}
