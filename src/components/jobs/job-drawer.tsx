"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ExternalLink,
  FileCheck2,
  History,
  Loader2,
  MessageSquare,
  Upload,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { useCan } from "@/hooks/use-can";
import { ACK_ALLOWED_TYPES, ACK_MAX_BYTES, checkAckFile } from "@/lib/jobs/acknowledgement";
import {
  JOB_STAGES,
  MAX_ACK_WAIVER_LENGTH,
  MAX_STAGE_REASON_LENGTH,
  STAGE_INFO,
  type JobStage,
} from "@/lib/jobs/stages";
import { jobSyncState } from "@/lib/jobs/sync-state";
import { clientLabel, orderLabel, type Job, type JobEvent, type TeamMember } from "@/lib/jobs/types";
import { JobWorkspacePanel } from "@/components/workspace/job-workspace-panel";
import { DueReasonFields, dueReasonProblem, type DueReasonValue } from "@/components/due-reason-fields";
import { describeDueReason, needsDueReason } from "@/lib/due-change";
import { SyncBadge } from "./job-card";
import { JobDriveButtons } from "@/components/google/job-drive-buttons";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary disabled:opacity-60";

export function StageChip({ stage }: { stage: JobStage }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
        STAGE_INFO[stage].tone,
      )}
    >
      {STAGE_INFO[stage].label}
    </span>
  );
}

function describeEvent(e: JobEvent, members: TeamMember[]): string {
  const name = (id: unknown) =>
    typeof id === "string" ? members.find((m) => m.user_id === id)?.full_name || "someone" : "nobody";
  switch (e.event_type) {
    case "created":
      return "Created the job";
    case "stage_changed": {
      const from = e.from_stage ? STAGE_INFO[e.from_stage]?.label : "?";
      const to = e.to_stage ? STAGE_INFO[e.to_stage]?.label : "?";
      const reason = typeof e.details?.reason === "string" ? `: "${e.details.reason}"` : "";
      if (e.details?.without_ack) return `Closed without an acknowledgement${reason}`;
      return `Moved from ${from} to ${to}${reason}`;
    }
    case "assigned":
      return `Assigned to ${name(e.details?.to)}`;
    case "due_date_changed": {
      const what = e.details?.to ? `Set the due date to ${String(e.details.to)}` : "Cleared the due date";
      const why = typeof e.details?.reason === "string"
        ? `: ${describeDueReason(e.details.reason, typeof e.details.note === "string" ? e.details.note : null)}`
        : "";
      return `${what}${why}`;
    }
    case "notes_updated":
      return "Updated the notes";
    case "acknowledgement_uploaded":
      return `Uploaded the acknowledgement${e.details?.ack_number ? ` (${String(e.details.ack_number)})` : ""}`;
    default:
      return e.event_type.replace(/_/g, " ");
  }
}

interface JobDrawerProps {
  jobId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: TeamMember[];
  canEdit: boolean;
  onChanged: (job: Job) => void;
}

export function JobDrawer({ jobId, open, onOpenChange, members, canEdit, onChanged }: JobDrawerProps) {
  const [job, setJob] = useState<Job | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Stage-move forms that need extra input.
  const [pending, setPending] = useState<null | "awaiting_client" | "closed">(null);
  const [reason, setReason] = useState("");
  const [ackFile, setAckFile] = useState<File | null>(null);
  const [ackNumber, setAckNumber] = useState("");
  const [notesDraft, setNotesDraft] = useState("");
  // Close without acknowledgement (Team Members and up, migrations 094/095).
  const canWaiveAck = useCan("close-without-ack");
  const [waiverOpen, setWaiverOpen] = useState(false);
  const [waiverReason, setWaiverReason] = useState("");
  // A set due date being moved: held here until a reason is picked.
  const [pendingDue, setPendingDue] = useState<string | null>(null);
  const [dueReason, setDueReason] = useState<DueReasonValue>({ reason: "", note: "" });

  const load = useCallback(async () => {
    if (!jobId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not load the job");
        return;
      }
      setJob(data.job);
      setEvents(data.events ?? []);
      setConversationId(data.conversation_id ?? null);
      setNotesDraft(data.job?.notes ?? "");
      setPendingDue(null);
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    if (open && jobId) {
      setPending(null);
      setReason("");
      setAckFile(null);
      setAckNumber("");
      void load();
    }
  }, [open, jobId, load]);

  const applySaved = useCallback(
    async (saved: Job) => {
      setJob(saved);
      onChanged(saved);
      setPending(null);
      setReason("");
      setAckFile(null);
      setAckNumber("");
      // Refresh history.
      const res = await fetch(`/api/jobs/${saved.id}`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setEvents(data.events ?? []);
      }
    },
    [onChanged],
  );

  const patch = useCallback(
    async (body: Record<string, unknown>, success: string) => {
      if (!job) return false;
      setSaving(true);
      try {
        const res = await fetch(`/api/jobs/${job.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(data.error || "Could not save");
          return false;
        }
        toast.success(success);
        await applySaved(data.job);
        return true;
      } finally {
        setSaving(false);
      }
    },
    [job, applySaved],
  );

  const moveTo = (stage: JobStage) => {
    if (!job) return;
    if (stage === "awaiting_client") {
      setPending("awaiting_client");
      return;
    }
    if (stage === "closed" && !job.ack_file_path) {
      setWaiverOpen(false);
      setPending("closed");
      return;
    }
    void patch({ stage }, `Moved to ${STAGE_INFO[stage].label}`);
  };

  const uploadAck = async () => {
    if (!job || !ackFile) return;
    const check = checkAckFile(ackFile);
    if (!check.ok) {
      toast.error(check.error);
      return;
    }
    setSaving(true);
    try {
      const form = new FormData();
      form.append("file", ackFile);
      if (ackNumber.trim()) form.append("ack_number", ackNumber.trim());
      const res = await fetch(`/api/jobs/${job.id}/acknowledgement`, { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not upload the acknowledgement");
        return;
      }
      toast.success("Acknowledgement uploaded and job closed");
      await applySaved(data.job);
    } finally {
      setSaving(false);
    }
  };

  const retrySync = async () => {
    if (!job) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/jobs/${job.id}/sync`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not retry");
        return;
      }
      toast.success("Sending to the website again");
      // Give the delivery a moment, then show the outcome.
      await new Promise((r) => setTimeout(r, 2500));
      const fresh = await fetch(`/api/jobs/${job.id}`, { cache: "no-store" });
      if (fresh.ok) {
        const body = await fresh.json();
        setJob(body.job);
        onChanged(body.job);
      }
    } finally {
      setSaving(false);
    }
  };

  const disabled = !canEdit || saving || loading;
  const sync = job ? jobSyncState(job) : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        {!job || loading ? (
          <div className="flex h-40 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="flex flex-col gap-5 pb-6">
            <SheetHeader className="pr-10">
              <SheetTitle className="text-base">{clientLabel(job)}</SheetTitle>
              <SheetDescription>
                {job.service_name} · {orderLabel(job)}
              </SheetDescription>
              <div className="pt-1">
                <StageChip stage={job.stage} />
                {job.stage === "awaiting_client" && job.stage_reason && (
                  <p className="mt-2 rounded-md bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-200">
                    Waiting for: {job.stage_reason}
                  </p>
                )}
              </div>
            </SheetHeader>

            {/* Links */}
            <div className="flex flex-wrap gap-2 px-4">
              {conversationId ? (
                <Link
                  href={`/inbox?c=${conversationId}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted"
                >
                  <MessageSquare className="h-3.5 w-3.5" /> WhatsApp chat
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border px-2.5 py-1.5 text-xs text-muted-foreground">
                  <MessageSquare className="h-3.5 w-3.5" /> No chat yet
                </span>
              )}
              {job.website_order_url && (
                <a
                  href={job.website_order_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Website order
                </a>
              )}
              {job.ack_file_path && (
                <a
                  href={`/api/jobs/${job.id}/acknowledgement`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 px-2.5 py-1.5 text-xs text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
                >
                  <FileCheck2 className="h-3.5 w-3.5" /> Acknowledgement
                  {job.ack_number ? ` · ${job.ack_number}` : ""}
                </a>
              )}
            </div>

            {/* Website sync */}
            {sync && (
              <div
                className={cn(
                  "mx-4 flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-xs",
                  sync.tone === "error" ? "border-red-500/30 bg-red-500/5" : "border-border",
                )}
              >
                <div className="min-w-0 space-y-0.5">
                  <SyncBadge state={sync} />
                  {sync.detail && <p className="break-words text-muted-foreground">{sync.detail}</p>}
                  {job.last_synced_at && (
                    <p className="text-muted-foreground">
                      Website shows: {job.last_website_status ?? "unknown"} · last sent{" "}
                      {new Date(job.last_synced_at).toLocaleString()}
                    </p>
                  )}
                </div>
                {sync.tone === "error" && canEdit && (
                  <Button variant="outline" size="sm" disabled={saving} onClick={() => void retrySync()}>
                    Retry
                  </Button>
                )}
              </div>
            )}

            {/* Stage */}
            <section className="space-y-2 px-4" aria-labelledby="job-stage-heading">
              <h3 id="job-stage-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Move to
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {JOB_STAGES.filter((s) => s !== job.stage).map((s) => (
                  <button
                    key={s}
                    type="button"
                    disabled={disabled}
                    onClick={() => moveTo(s)}
                    title={STAGE_INFO[s].hint}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-xs font-medium transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50",
                      STAGE_INFO[s].tone,
                      pending === s && "ring-2 ring-ring",
                    )}
                  >
                    {STAGE_INFO[s].label}
                  </button>
                ))}
              </div>
              {!canEdit && (
                <p className="text-xs text-muted-foreground">You can view jobs but not change them.</p>
              )}

              {pending === "awaiting_client" && (
                <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                  <Label htmlFor="job-reason">What do you need from the client?</Label>
                  <Textarea
                    id="job-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={MAX_STAGE_REASON_LENGTH}
                    rows={3}
                    placeholder="e.g. Clear copy of the PAN card and last month's bank statement"
                  />
                  <p className="text-[11px] text-muted-foreground">The client will see this on the website.</p>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => setPending(null)} disabled={saving}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      disabled={saving || !reason.trim()}
                      onClick={() =>
                        void patch({ stage: "awaiting_client", reason }, "Moved to Awaiting client")
                      }
                    >
                      {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Move to Awaiting client
                    </Button>
                  </div>
                </div>
              )}

              {pending === "closed" && (
                <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <p className="text-sm font-medium">Upload the acknowledgement to close this job</p>
                  <div className="space-y-1.5">
                    <Label htmlFor="job-ack-file">File (required: PDF or image, up to {ACK_MAX_BYTES / 1024 / 1024} MB)</Label>
                    <Input
                      id="job-ack-file"
                      type="file"
                      accept={Object.keys(ACK_ALLOWED_TYPES).join(",")}
                      onChange={(e) => setAckFile(e.target.files?.[0] ?? null)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="job-ack-number">Acknowledgement number (optional)</Label>
                    <Input
                      id="job-ack-number"
                      value={ackNumber}
                      onChange={(e) => setAckNumber(e.target.value)}
                      maxLength={100}
                      placeholder="e.g. ARN AA3602260288"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => setPending(null)} disabled={saving}>
                      Cancel
                    </Button>
                    <Button size="sm" disabled={saving || !ackFile} onClick={() => void uploadAck()}>
                      {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                      Upload and close
                    </Button>
                  </div>
                  {canWaiveAck && (
                    <div className="space-y-2 border-t border-emerald-500/20 pt-2">
                      {waiverOpen ? (
                        <>
                          <Label htmlFor="job-ack-waiver">Close without acknowledgement: why is there none?</Label>
                          <Textarea
                            id="job-ack-waiver"
                            value={waiverReason}
                            onChange={(e) => setWaiverReason(e.target.value)}
                            maxLength={MAX_ACK_WAIVER_LENGTH}
                            rows={2}
                            placeholder="e.g. US Accounting: no government filing; report sent to the client on 5 Dec"
                          />
                          <div className="flex justify-end gap-2">
                            <Button variant="ghost" size="sm" disabled={saving} onClick={() => setWaiverOpen(false)}>
                              Back
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={saving || !waiverReason.trim()}
                              onClick={() =>
                                void patch(
                                  { stage: "closed", close_without_ack: waiverReason.trim() },
                                  "Closed without acknowledgement",
                                ).then((ok) => {
                                  if (ok) setPending(null);
                                })
                              }
                            >
                              Close without acknowledgement
                            </Button>
                          </div>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                          onClick={() => {
                            setWaiverReason("");
                            setWaiverOpen(true);
                          }}
                        >
                          No acknowledgement for this service? Close without one
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Assignee + due date */}
            <section className="grid grid-cols-1 gap-3 px-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="job-assignee">Assigned to</Label>
                <select
                  id="job-assignee"
                  className={SELECT_CLASS}
                  value={job.assignee_id ?? ""}
                  disabled={disabled}
                  onChange={(e) =>
                    void patch(
                      { assignee_id: e.target.value || null },
                      e.target.value ? "Job assigned" : "Job unassigned",
                    )
                  }
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.full_name || m.email || "Unnamed"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="job-due">Due date</Label>
                <Input
                  id="job-due"
                  type="date"
                  value={pendingDue ?? job.due_date ?? ""}
                  disabled={disabled}
                  onChange={(e) => {
                    const next = e.target.value || null;
                    if (needsDueReason(job.due_date, next)) {
                      setPendingDue(next ?? "");
                      setDueReason({ reason: "", note: "" });
                    } else {
                      setPendingDue(null);
                      void patch({ due_date: next }, "Due date saved");
                    }
                  }}
                />
              </div>
              {pendingDue !== null && job.due_date ? (
                <div className="space-y-2 sm:col-span-2">
                  <DueReasonFields
                    from={job.due_date}
                    to={pendingDue || null}
                    value={dueReason}
                    onChange={setDueReason}
                    disabled={saving}
                  />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" disabled={saving} onClick={() => setPendingDue(null)}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      disabled={saving}
                      onClick={() => {
                        const problem = dueReasonProblem(dueReason);
                        if (problem) {
                          toast.error(problem);
                          return;
                        }
                        void patch(
                          { due_date: pendingDue || null, due_reason: dueReason.reason, due_note: dueReason.note.trim() || null },
                          "Due date changed",
                        ).then((ok) => {
                          if (ok) setPendingDue(null);
                        });
                      }}
                    >
                      Save new date
                    </Button>
                  </div>
                </div>
              ) : null}
            </section>

            {/* Notes */}
            <section className="space-y-1.5 px-4">
              <Label htmlFor="job-notes">Notes</Label>
              <Textarea
                id="job-notes"
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                rows={4}
                maxLength={5000}
                disabled={!canEdit}
                placeholder="Internal notes for the team (not shown to the client)"
              />
              {canEdit && notesDraft !== (job.notes ?? "") && (
                <div className="flex justify-end">
                  <Button size="sm" disabled={saving} onClick={() => void patch({ notes: notesDraft }, "Notes saved")}>
                    Save notes
                  </Button>
                </div>
              )}
            </section>

            <JobWorkspacePanel jobId={job.id} />

            <JobDriveButtons jobId={job.id} />

            {/* History */}
            <section className="space-y-2 px-4" aria-labelledby="job-history-heading">
              <h3
                id="job-history-heading"
                className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                <History className="h-3.5 w-3.5" /> History
              </h3>
              {events.length === 0 ? (
                <p className="text-xs text-muted-foreground">No history yet.</p>
              ) : (
                <ol className="space-y-2 border-l border-border pl-3">
                  {events.map((e) => (
                    <li key={e.id} className="text-xs">
                      <p className="text-foreground">{describeEvent(e, members)}</p>
                      <p className="text-muted-foreground">
                        {e.actor_name || "System"} ·{" "}
                        {new Date(e.created_at).toLocaleString(undefined, {
                          day: "numeric",
                          month: "short",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
