"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Inbox, Loader2, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { CONTACT_SOURCE_LABELS, isContactSource } from "@/lib/contacts/handled-by";

interface Client {
  id: string;
  name: string | null;
  phone: string | null;
  company: string | null;
}

interface JobRow {
  id: string;
  service_name: string;
  website_order_id: string;
  stage: string;
  due_date: string | null;
  created_at: string;
  contact: Client | Client[] | null;
}

interface NewClient extends Client {
  source: string | null;
  referred_by: string | null;
  created_at: string;
}

interface Member {
  user_id: string;
  full_name: string;
}

const SELECT_CLASS =
  "h-8 rounded-md border border-border bg-card px-2 text-sm text-foreground outline-none focus:border-primary disabled:opacity-50";

const clientOf = (j: JobRow) => (Array.isArray(j.contact) ? j.contact[0] : j.contact) ?? null;
const clientName = (c: Client | null) => c?.company || c?.name || c?.phone || "No client";

function waiting(iso: string) {
  const h = Math.floor((Date.now() - Date.parse(iso)) / 3_600_000);
  if (h < 1) return "< 1 h";
  if (h < 24) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

async function errorText(res: Response, fallback: string) {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error || `${fallback} (${res.status})`;
}

export default function ToAssignPage() {
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [clients, setClients] = useState<NewClient[]>([]);
  const [clientsAvailable, setClientsAvailable] = useState(true);
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/to-assign", { cache: "no-store" });
      if (!res.ok) throw new Error(await errorText(res, "Could not load the list"));
      const data = (await res.json()) as { jobs: JobRow[]; clients: NewClient[]; clients_available: boolean };
      setJobs(data.jobs);
      setClients(data.clients);
      setClientsAvailable(data.clients_available);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load the list");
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
      .then((d: { members?: Member[] }) => setMembers(d.members ?? []))
      .catch(() => setMembers([]));
  }, []);

  async function assignJob(job: JobRow, userId: string) {
    if (!userId) return;
    setBusy(job.id);
    try {
      const res = await fetch(`/api/jobs/${job.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assignee_id: userId }),
      });
      if (!res.ok) throw new Error(await errorText(res, "Could not assign"));
      toast.success(`Assigned to ${members.find((m) => m.user_id === userId)?.full_name ?? "them"}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not assign");
    } finally {
      setBusy(null);
    }
  }

  async function setHandler(c: NewClient, userId: string) {
    if (!userId) return;
    setBusy(c.id);
    try {
      const res = await fetch(`/api/contacts/${c.id}/handled-by`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId }),
      });
      if (!res.ok) throw new Error(await errorText(res, "Could not save"));
      toast.success(`${clientName(c)} is now handled by ${members.find((m) => m.user_id === userId)?.full_name ?? "them"}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(null);
    }
  }

  const memberOptions = (
    <>
      <option value="">Assign to…</option>
      {members.map((m) => (
        <option key={m.user_id} value={m.user_id}>
          {m.full_name || "Unnamed"}
        </option>
      ))}
    </>
  );

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <Inbox className="h-5 w-5" /> Needs an owner
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            New work nobody has yet. When you assign a new client&apos;s work, that person becomes the one who
            handles the client: their future website orders and recurring tasks go to them automatically.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Jobs nobody has ({jobs.length})</h2>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Client</th>
                <th className="px-3 py-2">Service</th>
                <th className="px-3 py-2">Order</th>
                <th className="px-3 py-2">Due</th>
                <th className="px-3 py-2">Waiting</th>
                <th className="px-3 py-2">Assign</th>
              </tr>
            </thead>
            <tbody>
              {loading && jobs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                  </td>
                </tr>
              ) : jobs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                    Every open job has someone. Nothing to assign.
                  </td>
                </tr>
              ) : (
                jobs.map((j) => {
                  const c = clientOf(j);
                  return (
                    <tr key={j.id} className="border-t border-border">
                      <td className="px-3 py-2">
                        <p className="font-medium">{clientName(c)}</p>
                        {c?.phone && <p className="text-xs text-muted-foreground">{c.phone}</p>}
                      </td>
                      <td className="px-3 py-2">{j.service_name}</td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">#{j.website_order_id}</td>
                      <td className="px-3 py-2 text-xs">{j.due_date ?? "—"}</td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">{waiting(j.created_at)}</td>
                      <td className="px-3 py-2">
                        <select
                          className={SELECT_CLASS}
                          value=""
                          disabled={busy === j.id}
                          onChange={(e) => void assignJob(j, e.target.value)}
                          aria-label={`Assign ${j.service_name} for ${clientName(c)}`}
                        >
                          {memberOptions}
                        </select>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">New clients nobody handles yet ({clients.length})</h2>
        <p className="text-xs text-muted-foreground">
          Clients added in the last 90 days from ads, referrals, the website or walk-ins. Pick who will handle them.
        </p>
        {!clientsAvailable ? (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
            This list starts working once the database update (092) is applied.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Client</th>
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2">Added</th>
                  <th className="px-3 py-2">Handled by</th>
                </tr>
              </thead>
              <tbody>
                {clients.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                      No new clients waiting.
                    </td>
                  </tr>
                ) : (
                  clients.map((c) => (
                    <tr key={c.id} className="border-t border-border">
                      <td className="px-3 py-2">
                        <p className="font-medium">{clientName(c)}</p>
                        {c.phone && <p className="text-xs text-muted-foreground">{c.phone}</p>}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {c.source && isContactSource(c.source) ? CONTACT_SOURCE_LABELS[c.source] : "—"}
                        {c.source === "referral" && c.referred_by && (
                          <span className="text-muted-foreground"> (from {c.referred_by})</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">{waiting(c.created_at)} ago</td>
                      <td className="px-3 py-2">
                        <select
                          className={SELECT_CLASS}
                          value=""
                          disabled={busy === c.id}
                          onChange={(e) => void setHandler(c, e.target.value)}
                          aria-label={`Who handles ${clientName(c)}`}
                        >
                          {memberOptions}
                        </select>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
