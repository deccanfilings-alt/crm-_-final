import { hostname } from "node:os";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { CronClaim, CronLock } from "./scheduler";

/**
 * CronLock backed by Postgres (migration 083: cron_runs +
 * cron_claim_run / cron_finish_run). Uses the service-role client.
 *
 * Any problem claiming (migration not applied, database unreachable)
 * comes back as "unavailable", and the scheduler then skips the run:
 * a job never runs without the lock.
 */
export function createDbCronLock(
  supabase: SupabaseClient,
  opts: { timeoutSeconds?: number; holder?: string } = {},
): CronLock {
  const holder = opts.holder ?? `${hostname()}:${process.pid}`;
  const timeoutSeconds = opts.timeoutSeconds ?? 600;

  return {
    async claim(path: string, slot: Date): Promise<CronClaim> {
      const { data, error } = await supabase.rpc("cron_claim_run", {
        p_job: path,
        p_slot: slot.toISOString(),
        p_holder: holder,
        p_timeout_seconds: timeoutSeconds,
      });
      if (error) {
        const missing = ["PGRST202", "42883", "42P01", "PGRST205"].includes(error.code ?? "");
        return {
          ok: false,
          reason: "unavailable",
          detail: missing ? "migration 083 not applied" : error.message || "database error",
        };
      }
      if (typeof data === "string" && data) return { ok: true, runId: data };
      return { ok: false, reason: "taken" };
    },

    async finish(runId, result) {
      const { error } = await supabase.rpc("cron_finish_run", {
        p_id: runId,
        p_status: result.status,
        p_duration_ms: Math.round(result.durationMs),
        p_error: result.error ?? null,
      });
      if (error) throw new Error(error.message);
    },
  };
}
