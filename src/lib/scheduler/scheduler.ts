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

/** Outcome of asking the shared lock for a run. */
export type CronClaim =
  | { ok: true; runId: string }
  | { ok: false; reason: "taken" }          // another process has this run, or the job is still running
  | { ok: false; reason: "unavailable"; detail: string }; // lock can't be checked: don't run

/**
 * Cross-process lock (see db-lock.ts). Claims one run of `path` for the
 * minute `slot`; only one claim per job per minute succeeds, and none
 * while another run of the job is still in progress.
 */
export interface CronLock {
  claim(path: string, slot: Date): Promise<CronClaim>;
  finish(runId: string, result: { status: number | null; durationMs: number; error?: string }): Promise<void>;
}

export interface SchedulerOptions {
  jobs: readonly CronJob[];
  /**
   * Shared lock across server processes. When given, a job only runs
   * after a successful claim: if the lock is taken or can't be reached,
   * the run is skipped (never run unprotected). Production always
   * passes one (start.ts).
   */
  lock?: CronLock;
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

  async function runJob(job: ParsedJob, at: Date): Promise<void> {
    if (inFlight.has(job.path)) {
      log(`[cron] ${job.path} skipped: previous run still in progress`);
      return;
    }
    inFlight.add(job.path);
    try {
      // Claim the run across all server processes before doing anything.
      let runId: string | null = null;
      if (opts.lock) {
        const slot = new Date(Math.floor(at.getTime() / 60_000) * 60_000);
        let claim: CronClaim;
        try {
          claim = await opts.lock.claim(job.path, slot);
        } catch (err) {
          claim = { ok: false, reason: "unavailable", detail: err instanceof Error ? err.message : String(err) };
        }
        if (!claim.ok) {
          log(
            claim.reason === "taken"
              ? `[cron] ${job.path} skipped: claimed by another process or still running`
              : `[cron] ${job.path} skipped: lock unavailable (${claim.detail})`,
          );
          return;
        }
        runId = claim.runId;
      }

      const started = Date.now();
      const controller = new AbortController();
      const abort = setTimeout(() => controller.abort(), timeoutMs);
      let status: number | null = null;
      let error: string | undefined;
      try {
        const res = await fetchImpl(opts.baseUrl + job.path, {
          method: "POST",
          headers: { Authorization: `Bearer ${opts.secret}` },
          signal: controller.signal,
        });
        status = res.status;
        // Drain the body so the connection is released; never log it.
        await res.arrayBuffer().catch(() => undefined);
        log(`[cron] ${job.path} ${res.ok ? "ok" : "error"} ${res.status} ${Date.now() - started}ms`);
      } catch (err) {
        error =
          controller.signal.aborted ? `timed out after ${timeoutMs}ms` :
          describeFetchError(err);
        log(`[cron] ${job.path} error ${error} ${Date.now() - started}ms`);
      } finally {
        clearTimeout(abort);
      }

      if (opts.lock && runId) {
        await opts.lock
          .finish(runId, { status, durationMs: Date.now() - started, error })
          .catch((err) =>
            log(`[cron] ${job.path} could not record the run result (${err instanceof Error ? err.message : err})`),
          );
      }
    } finally {
      inFlight.delete(job.path);
    }
  }

  async function tick(at: Date = now()): Promise<void> {
    const due = jobs.filter((j) => cronMatches(j.cron, at));
    await Promise.all(due.map((j) => runJob(j, at)));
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

/** "fetch failed" plus the network reason (e.g. ECONNREFUSED 127.0.0.1:3000), never headers. */
export function describeFetchError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as { cause?: { code?: unknown; address?: unknown; port?: unknown; message?: unknown } }).cause;
  if (!cause || typeof cause !== "object") return err.message;
  const where = typeof cause.address === "string" ? ` ${cause.address}${cause.port ? `:${cause.port}` : ""}` : "";
  const why = typeof cause.code === "string" ? cause.code : typeof cause.message === "string" ? cause.message : "";
  return why ? `${err.message}: ${why}${where}`.slice(0, 300) : err.message;
}
