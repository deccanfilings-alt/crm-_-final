"use client";

// My work: what needs the signed-in person now (docs/work-assignment.md, "My work").
// Four cards: tasks overdue or due today, open jobs, chats waiting for a
// reply, and clients newly handed to them. Data: GET /api/my-work.

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Briefcase, CheckSquare, Loader2, MessageCircle, RefreshCw, UserPlus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { JobDrawer, StageChip } from "@/components/jobs/job-drawer";
import { ContactDetailView } from "@/components/contacts/contact-detail-view";
import { useCan } from "@/hooks/use-can";
import type { JobStage } from "@/lib/jobs/stages";
import type { TeamMember } from "@/lib/jobs/types";

interface Client {
  id: string;
  name: string | null;
}
interface Task {
  id: string;
  title: string;
  priority: string;
  target_date: string;
  contact: Client | null;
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
  tasks: { overdue: Task[]; today: Task[]; overdue_total: number; today_total: number };
  jobs: JobItem[];
  jobs_total: number;
  chats: Chat[];
  chats_total: number;
  new_clients: NewClient[];
  new_clients_total: number;
}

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

function Card({
  icon,
  title,
  count,
  more,
  empty,
  children,
}: {
  icon: ReactNode;
  title: string;
  count: number;
  more?: { href: string; label: string };
  empty: string;
  children: ReactNode;
}) {
  return (
    <section className="flex min-h-0 flex-col rounded-lg border border-border bg-card">
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        {icon}
        <h2 className="font-semibold">{title}</h2>
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{count}</span>
        {more ? (
          <Link href={more.href} className="ml-auto text-xs text-primary hover:underline">
            {more.label}
          </Link>
        ) : null}
      </header>
      <div className="max-h-96 overflow-auto">
        {count === 0 ? <p className="px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p> : <ul className="divide-y divide-border">{children}</ul>}
      </div>
    </section>
  );
}

const ROW = "flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/60";

export default function MyWorkPage() {
  const canEdit = useCan("send-messages");
  const [data, setData] = useState<MyWork | null>(null);
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [contactId, setContactId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/my-work", { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not load your work");
      setData(d as MyWork);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load your work");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void fetch("/api/account/members", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((d: { members?: TeamMember[] }) =>
        setMembers((d.members ?? []).map((m) => ({ user_id: m.user_id, full_name: m.full_name, email: m.email }))),
      )
      .catch(() => setMembers([]));
  }, []);

  const taskRow = (t: Task, overdue: boolean) => (
    <li key={t.id}>
      <Link href={`/tasks?task=${t.id}`} className={ROW}>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{t.title}</span>
          {t.contact?.name ? <span className="block truncate text-xs text-muted-foreground">{t.contact.name}</span> : null}
        </span>
        {t.priority === "urgent" || t.priority === "high" ? (
          <span className="rounded bg-orange-500/15 px-1.5 py-0.5 text-xs text-orange-600 dark:text-orange-400">{t.priority}</span>
        ) : null}
        <span className={`shrink-0 text-xs ${overdue ? "font-medium text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>
          {overdue ? fmtDay(t.target_date) : "Today"}
        </span>
      </Link>
    </li>
  );

  const taskCount = data ? data.tasks.overdue_total + data.tasks.today_total : 0;

  return (
    <div className="flex h-full w-full flex-col space-y-4 overflow-auto">
      <div className="flex flex-wrap items-center gap-3 shrink-0">
        <h1 className="text-3xl font-bold tracking-tight">My work</h1>
        <Button variant="outline" size="icon" className="ml-auto" onClick={() => void load()} disabled={loading} title="Refresh">
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {!data ? (
        <div className="flex justify-center py-12 text-muted-foreground">
          {loading ? <Loader2 className="size-5 animate-spin" /> : "Could not load your work."}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card
            icon={<CheckSquare className="size-4 text-primary" />}
            title="Tasks: overdue and today"
            count={taskCount}
            more={{ href: "/tasks?view=open", label: "All open tasks" }}
            empty="Nothing overdue or due today."
          >
            {data.tasks.overdue.map((t) => taskRow(t, true))}
            {data.tasks.today.map((t) => taskRow(t, false))}
          </Card>

          <Card
            icon={<MessageCircle className="size-4 text-primary" />}
            title="Chats waiting for your reply"
            count={data.chats_total}
            more={{ href: "/inbox", label: "Inbox" }}
            empty="No client is waiting on you."
          >
            {data.chats.map((c) => (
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
          </Card>

          <Card
            icon={<Briefcase className="size-4 text-primary" />}
            title="My open jobs"
            count={data.jobs_total}
            more={{ href: "/jobs", label: "Jobs" }}
            empty="No open jobs assigned to you."
          >
            {data.jobs.map((j) => {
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
          </Card>

          <Card
            icon={<UserPlus className="size-4 text-primary" />}
            title="Clients handed to you (last 7 days)"
            count={data.new_clients_total}
            empty="No new clients this week."
          >
            {data.new_clients.map((c) => (
              <li key={c.id}>
                <button type="button" className={ROW} onClick={() => setContactId(c.id)}>
                  <span className="min-w-0 flex-1 truncate font-medium">{c.name || c.phone || "Unnamed client"}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{ago(c.since)} ago</span>
                </button>
              </li>
            ))}
          </Card>
        </div>
      )}

      <JobDrawer
        jobId={jobId}
        open={jobId !== null}
        onOpenChange={(o) => {
          if (!o) {
            setJobId(null);
            void load();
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
        onUpdated={() => void load()}
      />
    </div>
  );
}
