"use client";

// Tasks -> My tasks: "Waiting for you" (was the My work page). One slim row
// of counts: chats waiting for my reply, my open jobs, clients newly handed
// to me. Click one to see the list underneath. Data: GET /api/my-work.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Briefcase, ChevronDown, MessageCircle, UserPlus } from "lucide-react";

import { JobDrawer, StageChip } from "@/components/jobs/job-drawer";
import { ContactDetailView } from "@/components/contacts/contact-detail-view";
import { useCan } from "@/hooks/use-can";
import { cn } from "@/lib/utils";
import type { JobStage } from "@/lib/jobs/stages";
import type { TeamMember } from "@/lib/jobs/types";

interface Client {
  id: string;
  name: string | null;
}
interface JobItem {
  id: string;
  service_name: string | null;
  stage: JobStage;
  due_date: string | null;
  contact: Client | null;
}
interface Chat {
  id: string;
  last_customer_message_at: string | null;
  last_message_text: string | null;
  contact: (Client & { phone?: string | null }) | null;
}
interface NewClient {
  id: string;
  name: string | null;
  phone: string | null;
  since: string;
}
interface MyWork {
  today: string;
  jobs: JobItem[];
  jobs_total: number;
  chats: Chat[];
  chats_total: number;
  new_clients: NewClient[];
  new_clients_total: number;
}

type Panel = "chats" | "jobs" | "clients" | null;

function fmtDay(day: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function ago(iso: string | null): string {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (mins < 60) return `${mins}m`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

const ROW = "flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted/60";

export function WaitingForYou({ reloadKey }: { reloadKey: number }) {
  const canEdit = useCan("send-messages");
  const [data, setData] = useState<MyWork | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [contactId, setContactId] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/my-work", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: MyWork | null) => d && setData(d))
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  // Team list for the job drawer, only once a job is opened.
  useEffect(() => {
    if (!jobId || members.length) return;
    fetch("/api/account/members", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((d: { members?: TeamMember[] }) => setMembers((d.members ?? []).map((m) => ({ user_id: m.user_id, full_name: m.full_name, email: m.email }))))
      .catch(() => {});
  }, [jobId, members.length]);

  if (!data) return null;
  const lateJobs = data.jobs.filter((j) => j.due_date && j.due_date < data.today).length;
  const chips: { id: Exclude<Panel, null>; icon: typeof MessageCircle; count: number; label: string; urgent: boolean }[] = [
    { id: "chats", icon: MessageCircle, count: data.chats_total, label: `chat${data.chats_total === 1 ? "" : "s"} waiting for your reply`, urgent: data.chats_total > 0 },
    { id: "jobs", icon: Briefcase, count: data.jobs_total, label: `open job${data.jobs_total === 1 ? "" : "s"}${lateJobs ? ` (${lateJobs} late)` : ""}`, urgent: lateJobs > 0 },
    { id: "clients", icon: UserPlus, count: data.new_clients_total, label: `new client${data.new_clients_total === 1 ? "" : "s"} this week`, urgent: false },
  ];
  const shown = chips.filter((c) => c.count > 0);
  if (!shown.length) return null;

  return (
    <div className="shrink-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold uppercase tracking-wider text-muted-foreground">Also waiting for you</span>
        {shown.map(({ id, icon: Icon, count, label, urgent }) => (
          <button
            key={id}
            type="button"
            onClick={() => setPanel((p) => (p === id ? null : id))}
            aria-expanded={panel === id}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 transition-colors",
              panel === id ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted",
              urgent && panel !== id && "border-amber-500/50 text-amber-700 dark:text-amber-400",
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            <strong>{count}</strong> {label}
            <ChevronDown className={cn("h-3 w-3 transition-transform", panel === id && "rotate-180")} />
          </button>
        ))}
      </div>

      {panel && (
        <div className="max-h-64 overflow-y-auto rounded-lg border bg-card">
          <ul className="divide-y">
            {panel === "chats" &&
              data.chats.map((c) => (
                <li key={c.id}>
                  <Link href={`/inbox?c=${c.id}`} className={ROW}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{c.contact?.name || c.contact?.phone || "Unknown client"}</span>
                      {c.last_message_text ? <span className="block truncate text-xs text-muted-foreground">{c.last_message_text}</span> : null}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground" title="Waiting for">
                      {ago(c.last_customer_message_at)}
                    </span>
                  </Link>
                </li>
              ))}
            {panel === "jobs" &&
              data.jobs.map((j) => {
                const overdue = !!j.due_date && j.due_date < data.today;
                return (
                  <li key={j.id}>
                    <button type="button" className={ROW} onClick={() => setJobId(j.id)}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{j.service_name || "Job"}</span>
                        {j.contact?.name ? <span className="block truncate text-xs text-muted-foreground">{j.contact.name}</span> : null}
                      </span>
                      <StageChip stage={j.stage} />
                      <span className={`w-14 shrink-0 text-right text-xs ${overdue ? "font-medium text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>
                        {j.due_date ? fmtDay(j.due_date) : "No date"}
                      </span>
                    </button>
                  </li>
                );
              })}
            {panel === "clients" &&
              data.new_clients.map((c) => (
                <li key={c.id}>
                  <button type="button" className={ROW} onClick={() => setContactId(c.id)}>
                    <span className="min-w-0 flex-1 truncate font-medium">{c.name || c.phone || "Unnamed client"}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{ago(c.since)} ago</span>
                  </button>
                </li>
              ))}
          </ul>
          <div className="border-t px-3 py-1.5 text-right text-xs">
            <Link href={panel === "chats" ? "/inbox" : panel === "jobs" ? "/jobs" : "/contacts"} className="text-primary hover:underline">
              {panel === "chats" ? "Open the Inbox" : panel === "jobs" ? "All jobs" : "Contacts"}
            </Link>
          </div>
        </div>
      )}

      <JobDrawer
        jobId={jobId}
        open={jobId !== null}
        onOpenChange={(o) => {
          if (!o) {
            setJobId(null);
            load();
          }
        }}
        members={members}
        canEdit={canEdit}
        onChanged={() => {}}
      />
      <ContactDetailView
        open={contactId !== null}
        onOpenChange={(o) => {
          if (!o) setContactId(null);
        }}
        contactId={contactId}
        onUpdated={load}
      />
    </div>
  );
}
