/**
 * Next.js calls `register()` once when a server instance starts,
 * however it was started (`next start`, the standalone server Hostinger
 * runs, or server.js). That makes it the one reliable place to start
 * the in-process cron scheduler on Hostinger, where vercel.json crons
 * don't run.
 *
 * The scheduler only starts in production with CRON_SECRET set; see
 * src/lib/scheduler/start.ts.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startCronScheduler } = await import("@/lib/scheduler/start");
  startCronScheduler();
}
