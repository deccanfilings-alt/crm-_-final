/**
 * Time spent on a task (action_items.time_spent_minutes, migration 100).
 * Entered when the task is marked done; empty = not entered.
 */

export const MAX_TIME_SPENT_MINUTES = 6000; // 100 hours, same as the database check

/** Quick picks shown when marking a task done. */
export const QUICK_MINUTES = [5, 15, 30, 60, 120, 180] as const;

/** "5 min", "1 h", "1 h 30 min", "" for empty. */
export function formatMinutes(m: number | null | undefined): string {
  if (m === null || m === undefined || !Number.isFinite(m)) return "";
  const total = Math.max(0, Math.round(m));
  const h = Math.floor(total / 60);
  const min = total % 60;
  if (!h) return `${min} min`;
  return min ? `${h} h ${min} min` : `${h} h`;
}

/**
 * Validates a value from a request body.
 * undefined -> not sent; null -> clear it; whole number 0..6000 -> minutes.
 */
export function parseTimeSpent(v: unknown): { ok: true; value: number | null | undefined } | { ok: false; error: string } {
  if (v === undefined) return { ok: true, value: undefined };
  if (v === null) return { ok: true, value: null };
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > MAX_TIME_SPENT_MINUTES) {
    return { ok: false, error: "Time spent must be a whole number of minutes, up to 100 hours" };
  }
  return { ok: true, value: v };
}

/** Hours + minutes typed by a person -> minutes, or null if empty/invalid. */
export function toMinutes(hours: string, minutes: string): number | null {
  const h = hours.trim() === "" ? 0 : Number(hours);
  const m = minutes.trim() === "" ? 0 : Number(minutes);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || m < 0) return null;
  const total = Math.round(h * 60 + m);
  if (total <= 0 || total > MAX_TIME_SPENT_MINUTES) return null;
  return total;
}

/** Total minutes and how many tasks had a time, for a list of tasks. */
export function sumTimeSpent(tasks: Array<{ time_spent_minutes?: number | null }>): { minutes: number; withTime: number } {
  let minutes = 0;
  let withTime = 0;
  for (const t of tasks) {
    if (typeof t.time_spent_minutes === "number") {
      minutes += t.time_spent_minutes;
      withTime++;
    }
  }
  return { minutes, withTime };
}
