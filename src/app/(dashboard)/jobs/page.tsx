"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Briefcase, CloudDownload, Columns3, List, Loader2, Plus, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GatedButton } from "@/components/ui/gated-button";
import { JobCard, PaymentBadge, formatDueDate } from "@/components/jobs/job-card";
import { JobDrawer, StageChip } from "@/components/jobs/job-drawer";
import { NewJobDialog } from "@/components/jobs/new-job-dialog";
import { ImportJobsDialog } from "@/components/jobs/import-jobs-dialog";
import { ExportToSheetsButton } from "@/components/google/export-to-sheets-button";
import { jobsToCsv } from "@/lib/jobs/export";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { cn } from "@/lib/utils";
import { todayIST } from "@/lib/dates";
import { FINISHED_STAGES, JOB_STAGES, STAGE_INFO, isJobOverdue, type JobStage } from "@/lib/jobs/stages";
import { clientLabel, orderLabel, type Job, type TeamMember } from "@/lib/jobs/types";
import { jobPayment, matchesPaymentFilter, type PaymentFilter } from "@/lib/jobs/payment";

type View = "board" | "list";

const SELECT_CLASS =
  "h-9 rounded-lg border border-border bg-card px-2.5 text-sm text-foreground outline-none focus:border-primary";

export default function JobsPage() {
  const { user } = useAuth();
  const canEdit = useCan("send-messages"); // Team Member and up
  const canImport = useCan("edit-settings"); // Admin and up
  const today = todayIST();

  const [jobs, setJobs] = useState<Job[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);

  const [view, setView] = useState<View>("board");
  const [stageFilter, setStageFilter] = useState<"" | JobStage>("");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("");
  const [serviceFilter, setServiceFilter] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [paymentFilter, setPaymentFilter] = useState<"" | PaymentFilter>("");
  const [showFinished, setShowFinished] = useState(false);

  const [openJobId, setOpenJobId] = useState<string | null>(null);
  // Links like /jobs?job=<id> (job notifications) open that job.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("job");
    if (id && /^[0-9a-f-]{36}$/i.test(id)) setOpenJobId(id);
  }, []);
  const [newOpen, setNewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (showFinished) params.set("include_finished", "1");
      const res = await fetch(`/api/jobs?${params}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not load jobs");
        setJobs([]);
        return;
      }
      setJobs(data.jobs ?? []);
      setTruncated(!!data.truncated);
    } catch {
      setError("Could not reach the server");
    } finally {
      setLoading(false);
    }
  }, [showFinished]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    (async () => {
      const res = await fetch("/api/account/members", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      setMembers(
        ((data.members ?? []) as TeamMember[]).map((m) => ({
          user_id: m.user_id,
          full_name: m.full_name,
          email: m.email,
        })),
      );
    })();
  }, []);

  // Filters run in the browser on the loaded set: instant, and the
  // list is capped at 500 open jobs.
  const filtered = useMemo(() => {
    const svc = serviceFilter.trim().toLowerCase();
    return jobs.filter((j) => {
      if (stageFilter && j.stage !== stageFilter) return false;
      if (assigneeFilter === "me" && j.assignee_id !== user?.id) return false;
      if (assigneeFilter === "none" && j.assignee_id) return false;
      if (assigneeFilter && !["me", "none"].includes(assigneeFilter) && j.assignee_id !== assigneeFilter) return false;
      if (svc && !j.service_name.toLowerCase().includes(svc)) return false;
      if (overdueOnly && !isJobOverdue(j, today)) return false;
      if (paymentFilter && !matchesPaymentFilter(jobPayment(j), paymentFilter)) return false;
      return true;
    });
  }, [jobs, stageFilter, assigneeFilter, serviceFilter, overdueOnly, paymentFilter, user?.id, today]);

  const boardStages = useMemo(
    () => JOB_STAGES.filter((s) => showFinished || !FINISHED_STAGES.includes(s)),
    [showFinished],
  );

  const upsertJob = useCallback((job: Job) => {
    setJobs((prev) => {
      const i = prev.findIndex((j) => j.id === job.id);
      if (i === -1) return [job, ...prev];
      const next = [...prev];
      next[i] = job;
      return next;
    });
  }, []);

  const overdueCount = useMemo(() => jobs.filter((j) => isJobOverdue(j, today)).length, [jobs, today]);
  const owedCount = useMemo(() => jobs.filter((j) => jobPayment(j).owed).length, [jobs]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Briefcase className="h-6 w-6 text-primary" /> Jobs
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            One job per service, paid or not paid yet. {jobs.length} open
            {overdueCount > 0 && (
              <span className="font-medium text-red-600 dark:text-red-400"> · {overdueCount} overdue</span>
            )}
            {owedCount > 0 && (
              <button
                type="button"
                onClick={() => setPaymentFilter(paymentFilter === "owed" ? "" : "owed")}
                className="font-medium text-amber-700 hover:underline dark:text-amber-300"
              >
                {" "}· {owedCount} not paid
              </button>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="View">
            <button
              type="button"
              onClick={() => setView("board")}
              aria-pressed={view === "board"}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium",
                view === "board" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Columns3 className="h-3.5 w-3.5" /> Board
            </button>
            <button
              type="button"
              onClick={() => setView("list")}
              aria-pressed={view === "list"}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium",
                view === "list" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <List className="h-3.5 w-3.5" /> List
            </button>
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading} aria-label="Refresh">
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          </Button>
          <ExportToSheetsButton title={`Jobs – ${today}`} getCsv={() => jobsToCsv(filtered)} disabled={!filtered.length} />
          {canImport && (
            <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
              <CloudDownload className="h-4 w-4" /> Import website orders
            </Button>
          )}
          <GatedButton canAct={canEdit} gateReason="create jobs" size="sm" onClick={() => setNewOpen(true)}>
            <Plus className="h-4 w-4" /> New job
          </GatedButton>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setAssigneeFilter(assigneeFilter === "me" ? "" : "me")}
          aria-pressed={assigneeFilter === "me"}
          className={cn(
            "h-9 rounded-lg border px-3 text-sm",
            assigneeFilter === "me"
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-border bg-card text-muted-foreground hover:text-foreground",
          )}
        >
          My jobs
        </button>
        <select
          aria-label="Stage"
          className={SELECT_CLASS}
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value as "" | JobStage)}
        >
          <option value="">All stages</option>
          {boardStages.map((s) => (
            <option key={s} value={s}>
              {STAGE_INFO[s].label}
            </option>
          ))}
        </select>
        <select
          aria-label="Assignee"
          className={SELECT_CLASS}
          value={assigneeFilter}
          onChange={(e) => setAssigneeFilter(e.target.value)}
        >
          <option value="">Everyone</option>
          <option value="me">Me</option>
          <option value="none">Unassigned</option>
          {members.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.full_name || m.email || "Unnamed"}
            </option>
          ))}
        </select>
        <select
          aria-label="Payment"
          className={SELECT_CLASS}
          value={paymentFilter}
          onChange={(e) => setPaymentFilter(e.target.value as "" | PaymentFilter)}
        >
          <option value="">Any payment</option>
          <option value="owed">Not paid (all)</option>
          <option value="not_paid">Not paid, not invoiced</option>
          <option value="invoiced">Invoiced, not paid</option>
          <option value="paid">Paid</option>
        </select>
        <Input
          aria-label="Service"
          value={serviceFilter}
          onChange={(e) => setServiceFilter(e.target.value)}
          placeholder="Service, e.g. GST"
          className="h-9 w-44"
        />
        <label className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
          Overdue
        </label>
        <label className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={showFinished} onChange={(e) => setShowFinished(e.target.checked)} />
          Show closed &amp; cancelled
        </label>
      </div>

      {truncated && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          Showing the first 500 jobs. Narrow the filters to see the rest.
        </p>
      )}

      {/* Content */}
      {loading && jobs.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : jobs.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-16 text-center">
          <Briefcase className="h-10 w-10 text-muted-foreground" />
          <p className="mt-3 font-medium">No jobs yet</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Website orders arrive by themselves. Add office orders with New job (tick “Not paid yet” for pre-orders), start work from a quotation, or make a task a job.
          </p>
        </div>
      ) : view === "board" ? (
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2">
          {boardStages
            .filter((s) => !stageFilter || s === stageFilter)
            .map((stage) => {
              const col = filtered.filter((j) => j.stage === stage);
              return (
                <section
                  key={stage}
                  aria-label={STAGE_INFO[stage].label}
                  className="flex w-64 shrink-0 flex-col rounded-xl border border-border bg-muted/30"
                >
                  <header className="flex items-center justify-between gap-2 px-3 py-2">
                    <StageChip stage={stage} />
                    <span className="text-xs tabular-nums text-muted-foreground">{col.length}</span>
                  </header>
                  <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
                    {col.length === 0 ? (
                      <p className="px-1 py-3 text-center text-xs text-muted-foreground">Nothing here</p>
                    ) : (
                      col.map((job) => (
                        <JobCard key={job.id} job={job} today={today} onOpen={(j) => setOpenJobId(j.id)} />
                      ))
                    )}
                  </div>
                </section>
              );
            })}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-border">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="sticky top-0 bg-muted/60 text-left text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Client</th>
                <th className="px-3 py-2 font-medium">Service</th>
                <th className="px-3 py-2 font-medium">Order</th>
                <th className="px-3 py-2 font-medium">Stage</th>
                <th className="px-3 py-2 font-medium">Assignee</th>
                <th className="px-3 py-2 font-medium">Due</th>
                <th className="px-3 py-2 font-medium">Payment</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                    No jobs match these filters.
                  </td>
                </tr>
              ) : (
                filtered.map((job) => {
                  const overdue = isJobOverdue(job, today);
                  return (
                    <tr
                      key={job.id}
                      onClick={() => setOpenJobId(job.id)}
                      className="cursor-pointer border-t border-border hover:bg-muted/40"
                    >
                      <td className="max-w-[12rem] truncate px-3 py-2 font-medium">
                        <button
                          type="button"
                          className="truncate text-left hover:underline focus-visible:outline-none focus-visible:underline"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenJobId(job.id);
                          }}
                        >
                          {clientLabel(job)}
                        </button>
                      </td>
                      <td className="max-w-[12rem] truncate px-3 py-2">{job.service_name}</td>
                      <td className="px-3 py-2 text-muted-foreground">{orderLabel(job)}</td>
                      <td className="px-3 py-2">
                        <StageChip stage={job.stage} />
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{job.assignee?.full_name || "Unassigned"}</td>
                      <td
                        className={cn(
                          "px-3 py-2 tabular-nums",
                          overdue ? "font-semibold text-red-600 dark:text-red-400" : "text-muted-foreground",
                        )}
                      >
                        {job.due_date ? formatDueDate(job.due_date) : "—"}
                      </td>
                      <td className="px-3 py-2 text-[11px]">
                        <PaymentBadge payment={jobPayment(job)} showPaid />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      <JobDrawer
        jobId={openJobId}
        open={openJobId !== null}
        onOpenChange={(o) => !o && setOpenJobId(null)}
        members={members}
        canEdit={canEdit}
        onChanged={(job) => {
          upsertJob(job);
          if (!showFinished && FINISHED_STAGES.includes(job.stage)) {
            toast.message(`${STAGE_INFO[job.stage].label} jobs are hidden. Tick “Show closed & cancelled” to see them.`);
          }
        }}
      />

      <NewJobDialog open={newOpen} onOpenChange={setNewOpen} members={members} onCreated={upsertJob} />
      {canImport && <ImportJobsDialog open={importOpen} onOpenChange={setImportOpen} onImported={() => void load()} />}
    </div>
  );
}
