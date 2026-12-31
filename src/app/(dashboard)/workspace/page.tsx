"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Download, ExternalLink, KeyRound, Loader2, MonitorSmartphone, RefreshCw, ShieldCheck } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { todayIST } from "@/lib/dates";
import { WORKSPACE_OPEN_LINK, formatSeconds } from "@/lib/workspace/links";
import { isBehind } from "@/lib/workspace/app-version";
import { ExportToSheetsButton } from "@/components/google/export-to-sheets-button";

interface Device {
  id: string;
  user_id: string;
  device_name: string;
  created_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
  /** Reported by the app from 0.1.10 (migration 096); null = not reported. */
  app_version?: string | null;
}

interface Day {
  user_id: string;
  day: string;
  active: number;
  portal: number;
  work: number;
  non_work: number;
  other: number;
  external: number;
  idle: number;
  break: number;
  /** Mouse clicks in portal tabs (count only; 0 from older app versions). */
  clicks?: number;
}

interface JobRow {
  job_id: string;
  active: number;
  portal: number;
  domains: Array<{ domain: string; seconds: number }>;
  job: { service_name: string; website_order_id: string; client: string | null } | null;
}

interface SiteRow {
  user_id: string;
  site: string;
  category: string;
  active: number;
  idle: number;
  clicks: number;
  domains: string[];
}

const CATEGORY_LABEL: Record<string, string> = {
  portal: "Portal",
  work: "Work",
  non_work: "Non-work",
  other: "Other",
  external: "Opened in Chrome",
};

interface Report {
  from: string;
  to: string;
  can_see_everyone: boolean;
  people: Array<{ user_id: string; name: string }>;
  days: Day[];
  /** Absent from an older server build. */
  sites?: SiteRow[];
  jobs: JobRow[];
  /** Migration 102; absent from an older server build. */
  clients?: Array<{ id: string; active: number; portal: number; name: string | null }>;
  tasks?: Array<{ id: string; active: number; portal: number; title: string | null; client: string | null }>;
  truncated: boolean;
}

const SELECT_CLASS =
  "h-9 rounded-lg border border-border bg-card px-2.5 text-sm text-foreground outline-none focus:border-primary";

function shiftDay(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "never";

async function errorText(res: Response, fallback: string) {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error || `${fallback} (${res.status})`;
}

export default function WorkspacePage() {
  const today = todayIST();
  const [from, setFrom] = useState(shiftDay(today, -6));
  const [to, setTo] = useState(today);
  const [person, setPerson] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [everyone, setEveryone] = useState<Array<{ user_id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);

  const [devices, setDevices] = useState<Device[]>([]);
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  const [pairing, setPairing] = useState<{ code: string; expires_at: string } | null>(null);
  const [pairBusy, setPairBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  const query = useMemo(() => {
    const p = new URLSearchParams({ from, to });
    if (person) p.set("user_id", person);
    return p.toString();
  }, [from, to, person]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/workspace/report?${query}`);
      // Tracked time is owner-only: everyone else just pairs and uses the app.
      if (res.status === 403) {
        setDenied(true);
        setReport(null);
        return;
      }
      if (!res.ok) throw new Error(await errorText(res, "Could not load the report"));
      const data = (await res.json()) as Report;
      setReport(data);
      if (!person) setEveryone(data.people);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the report");
    } finally {
      setLoading(false);
    }
  }, [query, person]);

  const loadDevices = useCallback(async () => {
    const res = await fetch("/api/workspace/devices");
    if (!res.ok) return;
    const data = (await res.json()) as { devices: Device[]; latest_version?: string | null };
    setDevices(data.devices);
    setLatestVersion(data.latest_version ?? null);
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);
  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  // The installer staff can download (null = none uploaded yet).
  const [installer, setInstaller] = useState<{ version: string; size: number; download_url: string } | null>(null);
  const [macInstaller, setMacInstaller] = useState<{ version: string; size: number; download_url: string } | null>(null);
  useEffect(() => {
    void fetch("/api/workspace/installer")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setInstaller(j))
      .catch(() => setInstaller(null));
    void fetch("/api/workspace/installer?platform=mac")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setMacInstaller(j))
      .catch(() => setMacInstaller(null));
  }, []);

  // Countdown for the pairing code.
  useEffect(() => {
    if (!pairing) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [pairing]);
  const secondsLeft = pairing ? Math.max(0, Math.round((Date.parse(pairing.expires_at) - now) / 1000)) : 0;

  async function makeCode() {
    setPairBusy(true);
    try {
      const res = await fetch("/api/workspace/pair", { method: "POST" });
      if (!res.ok) throw new Error(await errorText(res, "Could not make a code"));
      setPairing(await res.json());
      setNow(Date.now());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not make a code");
    } finally {
      setPairBusy(false);
    }
  }

  async function revoke(d: Device) {
    if (!confirm(`Revoke "${d.device_name}"? The app on that PC will stop sending time until it's paired again.`)) return;
    const res = await fetch(`/api/workspace/devices/${d.id}`, { method: "DELETE" });
    if (!res.ok) toast.error(await errorText(res, "Could not revoke"));
    else {
      toast.success("Device revoked");
      void loadDevices();
    }
  }

  const nameOf = (id: string) =>
    everyone.find((p) => p.user_id === id)?.name ?? report?.people.find((p) => p.user_id === id)?.name ?? "Unknown";

  const totals = useMemo(() => {
    const t = { active: 0, portal: 0, work: 0, non_work: 0, other: 0, idle: 0, break: 0, clicks: 0 };
    for (const d of report?.days ?? []) {
      t.active += d.active;
      t.portal += d.portal;
      t.work += d.work;
      t.non_work += d.non_work;
      t.other += d.other + d.external;
      t.idle += d.idle;
      t.break += d.break;
      t.clicks += d.clicks ?? 0;
    }
    return t;
  }, [report]);

  const lead = report?.can_see_everyone ?? false;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <MonitorSmartphone className="h-5 w-5" /> Workspace
          </h1>
          <p className="text-sm text-muted-foreground">
            {denied
              ? "Download the Deccan Filings Workspace app and pair it with your PC. Tracked time is visible to the owner only."
              : "Time spent in the Deccan Filings Workspace app, per person, per site and per job. Only owners see this."}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          {/* Starts the installed app, or brings it to the front; it reopens
              your last tabs and job. Already paired PCs don't need a code. */}
          <a href={WORKSPACE_OPEN_LINK} className={buttonVariants({ size: "sm" })}>
            <ExternalLink className="h-4 w-4" /> Open the Workspace app
          </a>
          <p className="text-xs text-muted-foreground">Your tabs and job from last time reopen. No new code needed.</p>
          {installer && (
            <a
              href={installer.download_url}
              className={buttonVariants({ size: "sm", variant: "outline" })}
              title="Windows installer for this PC. Install once, then pair with a code below."
            >
              <Download className="h-4 w-4" /> Download for Windows (v{installer.version}, {Math.round(installer.size / 1048576)} MB)
            </a>
          )}
          {macInstaller && (
            <a
              href={macInstaller.download_url}
              className={buttonVariants({ size: "sm", variant: "outline" })}
              title="One app for every Mac (Apple chip and Intel). First time: System Settings → Privacy & Security → Open Anyway."
            >
              <Download className="h-4 w-4" /> Download for Mac (v{macInstaller.version}, {Math.round(macInstaller.size / 1048576)} MB)
            </a>
          )}
          {macInstaller && (
            <p className="text-xs text-muted-foreground">
              Mac, first time: open the downloaded file, drag the app into Applications, open it, then System Settings → Privacy &amp; Security → <b>Open Anyway</b>.
              New versions: download again from here.
            </p>
          )}
        </div>
      </div>

      {/* Pairing + devices */}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="h-4 w-4" /> Pair the app on this PC
          </h2>
          <p className="text-xs text-muted-foreground">
            Open Deccan Filings Workspace, choose <b>Pair with CRM</b>, and type this code. It works once, for 10 minutes.
          </p>
          {pairing && secondsLeft > 0 ? (
            <div className="space-y-1">
              <p className="font-mono text-3xl font-semibold tracking-widest">{pairing.code}</p>
              <p className="text-xs text-muted-foreground">
                Expires in {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}
              </p>
            </div>
          ) : (
            <Button size="sm" onClick={() => void makeCode()} disabled={pairBusy}>
              {pairBusy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {pairing ? "Make a new code" : "Make a pairing code"}
            </Button>
          )}
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            The app records sites and time only: never what you type, passwords, page contents, screenshots or searches.
            Identifiers like PAN, Aadhaar, phone, e-mail and GSTIN are masked.
          </p>
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h2 className="text-sm font-semibold">{lead ? "Paired devices (everyone)" : "Your paired devices"}</h2>
          {devices.length === 0 ? (
            <p className="text-xs text-muted-foreground">No devices paired yet.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {devices.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {d.device_name}
                      {lead && <span className="font-normal text-muted-foreground"> · {nameOf(d.user_id)}</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {d.revoked_at ? `Revoked ${when(d.revoked_at)}` : `Last seen ${when(d.last_seen_at)}`}
                      {!d.revoked_at && !d.device_name.startsWith("Chrome · ") && (
                        <>
                          {" · "}
                          {d.app_version ? (
                            <span className={isBehind(d.app_version, latestVersion) ? "font-medium text-amber-600" : undefined}>
                              App {d.app_version}
                              {isBehind(d.app_version, latestVersion) && ` (update to ${latestVersion} waiting)`}
                            </span>
                          ) : (
                            <span title="Versions are reported from 0.1.10">App version not reported yet</span>
                          )}
                        </>
                      )}
                    </p>
                  </div>
                  {!d.revoked_at && (
                    <Button size="sm" variant="outline" onClick={() => void revoke(d)}>
                      Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {!denied && (
      <>
      {/* Filters */}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted-foreground">
          From
          <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="h-9 w-40" />
        </label>
        <label className="text-xs text-muted-foreground">
          To
          <Input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} className="h-9 w-40" />
        </label>
        {lead && (
          <label className="text-xs text-muted-foreground">
            Person
            <select className={`${SELECT_CLASS} block`} value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">Everyone</option>
              {everyone.map((p) => (
                <option key={p.user_id} value={p.user_id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button size="sm" variant="outline" onClick={() => void loadReport()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
        <a
          href={`/api/workspace/report?${query}&format=csv`}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-muted"
        >
          <Download className="h-4 w-4" /> CSV
        </a>
        <a
          href={`/api/workspace/report?${query}&format=csv&view=sites`}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-muted"
        >
          <Download className="h-4 w-4" /> Sites CSV
        </a>
        <ExportToSheetsButton
          className="h-9"
          title="Workspace time report"
          getCsv={async () => {
            const r = await fetch(`/api/workspace/report?${query}&format=csv`);
            if (!r.ok) throw new Error("Couldn't load the report");
            return r.text();
          }}
        />
      </div>

      {error && <p role="alert" className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {report?.truncated && (
        <p className="text-xs text-amber-700 dark:text-amber-300">Too much activity in this range: only the first 50,000 entries are counted. Pick fewer days.</p>
      )}

      {/* Totals */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {(
          [
            ["Active", totals.active],
            ["Portals", totals.portal],
            ["Work sites", totals.work],
            ["Non-work", totals.non_work],
            ["Other", totals.other],
            ["Idle", totals.idle],
            ["Breaks", totals.break],
          ] as const
        ).map(([label, s]) => (
          <div key={label} className="rounded-lg border border-border bg-card p-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="text-lg font-semibold">{formatSeconds(s)}</p>
          </div>
        ))}
        <div className="rounded-lg border border-border bg-card p-3" title="Mouse clicks in the app's website tabs (not the CRM pane). Only the number is recorded.">
          <p className="text-xs text-muted-foreground">Clicks</p>
          <p className="text-lg font-semibold">{totals.clicks.toLocaleString("en-IN")}</p>
        </div>
      </div>

      {/* Per person per day */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">By day</h2>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Date</th>
                {lead && <th className="px-3 py-2">Person</th>}
                <th className="px-3 py-2 text-right">Active</th>
                <th className="px-3 py-2 text-right">Portals</th>
                <th className="px-3 py-2 text-right">Work</th>
                <th className="px-3 py-2 text-right">Non-work</th>
                <th className="px-3 py-2 text-right">Other</th>
                <th className="px-3 py-2 text-right">Idle</th>
                <th className="px-3 py-2 text-right">Breaks</th>
                <th className="px-3 py-2 text-right" title="Mouse clicks in the app's website tabs (count only)">Clicks</th>
              </tr>
            </thead>
            <tbody>
              {loading && !report ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-muted-foreground">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                  </td>
                </tr>
              ) : (report?.days.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-muted-foreground">
                    No Workspace time in this range.
                  </td>
                </tr>
              ) : (
                report!.days.map((d) => (
                  <tr key={`${d.user_id}-${d.day}`} className="border-t border-border">
                    <td className="px-3 py-2">{d.day}</td>
                    {lead && <td className="px-3 py-2">{nameOf(d.user_id)}</td>}
                    <td className="px-3 py-2 text-right font-medium">{formatSeconds(d.active)}</td>
                    <td className="px-3 py-2 text-right">{formatSeconds(d.portal)}</td>
                    <td className="px-3 py-2 text-right">{formatSeconds(d.work)}</td>
                    <td className="px-3 py-2 text-right">{formatSeconds(d.non_work)}</td>
                    <td className="px-3 py-2 text-right">{formatSeconds(d.other + d.external)}</td>
                    <td className="px-3 py-2 text-right">{formatSeconds(d.idle)}</td>
                    <td className="px-3 py-2 text-right">{formatSeconds(d.break)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{(d.clicks ?? 0).toLocaleString("en-IN")}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Per person per site */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">By site</h2>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                {lead && <th className="px-3 py-2">Person</th>}
                <th className="px-3 py-2">Site</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2 text-right">Time</th>
                <th className="px-3 py-2 text-right">Idle</th>
                <th className="px-3 py-2 text-right" title="Mouse clicks in the app's website tabs (count only)">Clicks</th>
              </tr>
            </thead>
            <tbody>
              {(report?.sites?.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={lead ? 6 : 5} className="px-3 py-6 text-center text-muted-foreground">
                    No site time in this range.
                  </td>
                </tr>
              ) : (
                report!.sites!.map((s) => (
                  <tr key={`${s.user_id}-${s.site}-${s.category}`} className="border-t border-border">
                    {lead && <td className="px-3 py-2">{nameOf(s.user_id)}</td>}
                    <td className="px-3 py-2" title={s.domains.join(", ")}>
                      {s.site}
                      {s.domains.length > 0 && s.domains[0] !== s.site && (
                        <span className="ml-1.5 text-xs text-muted-foreground">
                          {s.domains.length === 1 ? s.domains[0] : `${s.domains.length} addresses`}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{CATEGORY_LABEL[s.category] ?? s.category}</td>
                    <td className="px-3 py-2 text-right font-medium">{formatSeconds(s.active)}</td>
                    <td className="px-3 py-2 text-right">{formatSeconds(s.idle)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{s.clicks.toLocaleString("en-IN")}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Per job */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">By job</h2>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Job</th>
                <th className="px-3 py-2">Client</th>
                <th className="px-3 py-2 text-right">Active</th>
                <th className="px-3 py-2">Portals</th>
              </tr>
            </thead>
            <tbody>
              {(report?.jobs.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                    No time logged against a job in this range.
                  </td>
                </tr>
              ) : (
                report!.jobs.map((j) => (
                  <tr key={j.job_id} className="border-t border-border">
                    <td className="px-3 py-2">
                      {j.job ? `${j.job.service_name} · ${j.job.website_order_id}` : "Deleted job"}
                    </td>
                    <td className="px-3 py-2">{j.job?.client ?? "—"}</td>
                    <td className="px-3 py-2 text-right font-medium">{formatSeconds(j.active)}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {j.domains.slice(0, 3).map((d) => `${d.domain} ${formatSeconds(d.seconds)}`).join(", ") || "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Per client and per task (app 0.1.11 picks tasks and clients; job time counts for its client) */}
      <div className="grid gap-4 lg:grid-cols-2">
        <TimeTable
          heading="By client"
          empty="No time logged for a client in this range."
          cols={["Client", "Active", "Portals"]}
          rows={(report?.clients ?? []).map((c) => ({ key: c.id, cells: [c.name ?? "Deleted client", formatSeconds(c.active), formatSeconds(c.portal)] }))}
        />
        <TimeTable
          heading="By task"
          empty="No time logged against a task in this range."
          cols={["Task", "Active", "Portals"]}
          rows={(report?.tasks ?? []).map((t) => ({
            key: t.id,
            cells: [t.title ? (t.client ? `${t.title} · ${t.client}` : t.title) : "Deleted task", formatSeconds(t.active), formatSeconds(t.portal)],
          }))}
        />
      </div>
      </>
      )}
    </div>
  );
}

function TimeTable({ heading, empty, cols, rows }: { heading: string; empty: string; cols: string[]; rows: Array<{ key: string; cells: string[] }> }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">{heading}</h2>
      <div className="max-h-96 overflow-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              {cols.map((c, i) => (
                <th key={c} className={`px-3 py-2${i > 0 ? " text-right" : ""}`}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={cols.length} className="px-3 py-6 text-center text-muted-foreground">
                  {empty}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.key} className="border-t border-border">
                  {r.cells.map((c, i) => (
                    <td key={i} className={`px-3 py-2${i > 0 ? " text-right tabular-nums" : " max-w-[18rem] truncate"}${i === 1 ? " font-medium" : ""}`}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
