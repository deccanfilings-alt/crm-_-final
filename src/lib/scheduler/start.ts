import vercelConfig from "../../../vercel.json";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { createDbCronLock } from "./db-lock";
import { createCronScheduler, parseJobs, type CronJob, type CronScheduler } from "./scheduler";

/**
 * Decide whether to run the in-process cron scheduler, and start it.
 *
 * Runs only when ALL of these hold:
 *   - NODE_ENV is "production" (never in `next dev` or tests);
 *   - CRON_SCHEDULER is not "off" (set it to use hPanel cron or an
 *     external pinger instead);
 *   - CRON_SECRET is set (the cron routes reject calls without it).
 *
 * Schedules come from vercel.json so the two hosts can't drift apart.
 * CRON_JOBS (optional, comma-separated route names such as
 * "bridge-outbox,bridge-reconcile") runs only those jobs.
 * Jobs are called on this server itself: http://127.0.0.1:<PORT>, or at
 * CRON_BASE_URL when set (e.g. https://crm.deccanfilings.com, for hosts
 * where the app isn't reachable on 127.0.0.1, such as Hostinger).
 */

type Env = Record<string, string | undefined>;

export function cronJobsFromVercelConfig(config: { crons?: CronJob[] } = vercelConfig): CronJob[] {
  return (config.crons ?? []).map(({ path, schedule }) => ({ path, schedule }));
}

export type SchedulerDecision =
  | { start: true; baseUrl: string; secret: string; jobs: CronJob[] }
  | { start: false; reason: string };

export function decideScheduler(env: Env, jobs: CronJob[] = cronJobsFromVercelConfig()): SchedulerDecision {
  if (env.NODE_ENV !== "production") return { start: false, reason: "not production" };
  if ((env.CRON_SCHEDULER ?? "").toLowerCase() === "off") {
    return { start: false, reason: "CRON_SCHEDULER=off" };
  }
  if (!env.CRON_SECRET) {
    return { start: false, reason: "CRON_SECRET is not set; cron jobs will not run" };
  }
  const only = (env.CRON_JOBS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (only.length > 0) jobs = jobs.filter((j) => only.includes(j.path.split("/").pop() ?? ""));
  if (jobs.length === 0) return { start: false, reason: "no cron jobs to run (vercel.json / CRON_JOBS)" };
  parseJobs(jobs); // throw early on a bad schedule
  const custom = cronBaseUrl(env.CRON_BASE_URL);
  if (custom === "invalid") return { start: false, reason: "CRON_BASE_URL must be an http(s) address like https://crm.example.com" };
  const port = env.PORT || "3000";
  return { start: true, baseUrl: custom ?? `http://127.0.0.1:${port}`, secret: env.CRON_SECRET, jobs };
}

/** CRON_BASE_URL as an origin (no trailing slash or path), null when unset, "invalid" otherwise. */
function cronBaseUrl(raw: string | undefined): string | null | "invalid" {
  const v = (raw ?? "").trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "invalid";
    if (u.username || u.password) return "invalid";
    return u.origin;
  } catch {
    return "invalid";
  }
}

const GLOBAL_KEY = "__dfCronScheduler";

/** Start once per process; later calls return the running scheduler. */
export function startCronScheduler(env: Env = process.env): CronScheduler | null {
  const g = globalThis as unknown as Record<string, CronScheduler | undefined>;
  if (g[GLOBAL_KEY]) return g[GLOBAL_KEY]!;

  const decision = decideScheduler(env);
  if (!decision.start) {
    if (env.NODE_ENV === "production") console.warn(`[cron] scheduler not started: ${decision.reason}`);
    return null;
  }
  // Every run is claimed in the database first, so several server
  // processes never run the same job twice (migration 083).
  const scheduler = createCronScheduler({
    jobs: decision.jobs,
    baseUrl: decision.baseUrl,
    secret: decision.secret,
    lock: createDbCronLock(supabaseAdmin()),
  });
  g[GLOBAL_KEY] = scheduler;
  console.log(
    `[cron] scheduler started: ${decision.jobs.map((j) => `${j.path} (${j.schedule})`).join(", ")}`,
  );
  return scheduler;
}
