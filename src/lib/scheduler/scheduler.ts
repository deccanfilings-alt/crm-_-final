import { cronMatches, parseCron, type CronSchedule } from "./cron";

/**
 * In-process scheduler for the app's cron routes.
 *
 * Vercel Cron (vercel.json) doesn't exist on Hostinger, so the server
 * calls its own cron routes over HTTP on the same schedules: once a
 * minute it checks which jobs are due and POSTs to them with
 * `Authorization: Bearer <CRON_SECRET>`, exactly like an external
 * scheduler would. The routes keep doing their own auth.
 *
 * A job whose previous run hasn't finished is skipped (no overlapping
 * runs); a run that hangs is aborted after `timeoutMs` so the job isn't
 * blocked forever. One log line per run: path, status, duration. No
 * request or response bodies are logged.
 */

export interface CronJob {
  path: string;
  schedule: string;
}

interface ParsedJob extends CronJob {
  cron: CronSchedule;
}

export interface SchedulerOptions {
  jobs: readonly CronJob[];
  /** e.g. http://127.0.0.1:3000 */
  baseUrl: string;
  secret: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
  now?: () => Date;
}

export interface CronScheduler {
  /** Run every job due at `at` (exposed for tests and manual runs). */
  tick(at?: Date): Promise<void>;
  /** Paths currently running. */
  running(): string[];
  stop(): void;
}

export function parseJobs(jobs: readonly CronJob[]): ParsedJob[] {
  return jobs.map((j) => {
    if (!j.path.startsWith("/api/")) {
      throw new Error(`Cron path must start with /api/: ${j.path}`);
    }
    return { ...j, cron: parseCron(j.schedule) };
  });
}

export function createCronScheduler(opts: SchedulerOptions): CronScheduler {
  const jobs = parseJobs(opts.jobs);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const log = opts.log ?? ((line: string) => console.log(line));
  const now = opts.now ?? (() => new Date());
  const timeoutMs = opts.timeoutMs ?? 10 * 60 * 1000;
  const inFlight = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  async function runJob(job: ParsedJob): Promise<void> {
    if (inFlight.has(job.path)) {
      log(`[cron] ${job.path} skipped: previous run still in progress`);
      return;
    }
    inFlight.add(job.path);
    const started = Date.now();
    const controller = new AbortController();
    const abort = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(opts.baseUrl + job.path, {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.secret}` },
        signal: controller.signal,
      });
      // Drain the body so the connection is released; never log it.
      await res.arrayBuffer().catch(() => undefined);
      log(`[cron] ${job.path} ${res.ok ? "ok" : "error"} ${res.status} ${Date.now() - started}ms`);
    } catch (err) {
      const reason =
        controller.signal.aborted ? `timed out after ${timeoutMs}ms` :
        err instanceof Error ? err.message : String(err);
      log(`[cron] ${job.path} error ${reason} ${Date.now() - started}ms`);
    } finally {
      clearTimeout(abort);
      inFlight.delete(job.path);
    }
  }

  async function tick(at: Date = now()): Promise<void> {
    const due = jobs.filter((j) => cronMatches(j.cron, at));
    await Promise.all(due.map(runJob));
  }

  function scheduleNext() {
    if (stopped) return;
    const t = now();
    // Fire a little after each minute boundary.
    const delay = 60_000 - (t.getTime() % 60_000) + 500;
    timer = setTimeout(() => {
      const at = now();
      void tick(at);
      scheduleNext();
    }, delay);
    // Don't keep a process alive just for the scheduler.
    if (typeof timer === "object" && timer && "unref" in timer) timer.unref();
  }

  scheduleNext();

  return {
    tick,
    running: () => [...inFlight],
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
