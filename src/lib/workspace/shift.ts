// Linked break: what the Workspace app needs to know about the CRM clock
// (docs/workspace.md, "Linked break"). Used by /api/workspace/shift.
import type { SupabaseClient } from "@supabase/supabase-js";

import { istDayStart } from "@/lib/wam/time";

export type ClockStatus = "none" | "active" | "paused";

export interface ClockState {
  /** none = not clocked in; active = working; paused = on a break. */
  status: ClockStatus;
  /** Clocked out earlier today (India time) and not clocked in again: the app pauses tracking. */
  clocked_out_today: boolean;
  /** Start of the current break, if on one. */
  break_started_at: string | null;
}

export const BREAK_ACTIONS = ["start_break", "resume"] as const;
export type BreakAction = (typeof BREAK_ACTIONS)[number];
export const isBreakAction = (v: unknown): v is BreakAction =>
  typeof v === "string" && (BREAK_ACTIONS as readonly string[]).includes(v);

type PgError = { code?: string; message: string };

/** The person's clock right now. Errors are returned, not thrown. */
export async function loadClock(
  admin: SupabaseClient,
  userId: string,
  now = new Date(),
): Promise<{ state: ClockState } | { error: PgError }> {
  const { data: open, error } = await admin
    .from("wam_shifts")
    .select("id, status")
    .eq("user_id", userId)
    .neq("status", "completed")
    .maybeSingle();
  if (error) return { error };

  if (open) {
    let started: string | null = null;
    if (open.status === "paused") {
      const { data: br, error: bErr } = await admin
        .from("wam_breaks")
        .select("started_at")
        .eq("shift_id", open.id)
        .is("ended_at", null)
        .maybeSingle();
      if (bErr) return { error: bErr };
      started = (br?.started_at as string | undefined) ?? null;
    }
    return {
      state: { status: open.status === "paused" ? "paused" : "active", clocked_out_today: false, break_started_at: started },
    };
  }

  const { data: done, error: dErr } = await admin
    .from("wam_shifts")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "completed")
    .gte("clock_out", istDayStart(now))
    .limit(1);
  if (dErr) return { error: dErr };
  return { state: { status: "none", clocked_out_today: (done ?? []).length > 0, break_started_at: null } };
}
