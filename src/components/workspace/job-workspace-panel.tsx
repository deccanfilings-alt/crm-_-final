"use client";

import { useEffect, useState } from "react";
import { MonitorSmartphone, Timer } from "lucide-react";

import { formatSeconds, PORTAL_LINKS, workspaceJobLink } from "@/lib/workspace/links";

interface JobTime {
  active_seconds: number;
  portal_seconds: number;
  domains: Array<{ domain: string; seconds: number }>;
}

type Loaded = { jobId: string; time: JobTime | null; hidden: boolean };

/**
 * Job drawer section: open the job in the Deccan Filings Workspace app
 * (dfworkspace:// link), and for owners only, the time logged on it there.
 */
export function JobWorkspacePanel({ jobId }: { jobId: string }) {
  // Keyed by job, so switching jobs shows "Loading" without resetting state in the effect.
  const [result, setResult] = useState<Loaded | null>(null);
  const current = result?.jobId === jobId ? result : null;
  const time = current?.time ?? null;
  const hidden = !!current?.hidden;
  const failed = !!current && !current.time && !hidden;

  useEffect(() => {
    let live = true;
    fetch(`/api/workspace/job-time?job_id=${encodeURIComponent(jobId)}`)
      .then(async (r) => {
        // 403: not the owner. Tracked time is owner-only, so show nothing.
        if (r.status === 403) return { jobId, time: null, hidden: true };
        if (!r.ok) throw new Error(String(r.status));
        return { jobId, time: (await r.json()) as JobTime, hidden: false };
      })
      .then((res) => live && setResult(res))
      .catch(() => live && setResult({ jobId, time: null, hidden: false }));
    return () => {
      live = false;
    };
  }, [jobId]);

  return (
    <section className="space-y-2 px-4" aria-labelledby="job-workspace-heading">
      <h3
        id="job-workspace-heading"
        className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
      >
        <MonitorSmartphone className="h-3.5 w-3.5" /> Workspace
      </h3>
      <div className="flex flex-wrap gap-2">
        {PORTAL_LINKS.map((p) => (
          <a
            key={p.key}
            href={workspaceJobLink(jobId, p.key)}
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted"
            title={`Open this job in Deccan Filings Workspace with ${p.label}`}
          >
            Open in Workspace · {p.label}
          </a>
        ))}
      </div>
      {!hidden && (
        <div className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Timer className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {failed ? (
            <span>Time logged isn&apos;t available.</span>
          ) : !time ? (
            <span>Loading time logged…</span>
          ) : time.active_seconds === 0 ? (
            <span>No Workspace time logged yet.</span>
          ) : (
            <span>
              <span className="font-medium text-foreground">{formatSeconds(time.active_seconds)}</span> logged
              {time.domains.length > 0 && (
                <> · {time.domains.slice(0, 4).map((d) => `${d.domain} ${formatSeconds(d.seconds)}`).join(", ")}</>
              )}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
