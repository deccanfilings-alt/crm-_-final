import { categorize, cleanTitle, maskSensitive, type CategoryRules, DEFAULT_RULES } from "./privacy";

/**
 * Checks one batch of activity segments from the Workspace app and
 * re-applies the privacy rules (the server's second safety net):
 * category comes from the server's rules, path and title only survive
 * for portal domains, both masked, and a path never keeps a query
 * string or fragment. Clicks are a plain count (never where or what),
 * capped at 10 per second of the segment; missing = 0 (older apps).
 */

export const MAX_BATCH = 500;
const MAX_SEGMENT_SECONDS = 24 * 60 * 60;
const FUTURE_SLACK_MS = 5 * 60 * 1000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

/** Kinds the app sends besides browsing: a private break and "Open in Chrome". */
export type SegmentCategory = ReturnType<typeof categorize> | "break" | "external";

export interface ActivityRow {
  id: string;
  job_id: string | null;
  /** The task picked in the app (0.1.11+, migration 102). */
  action_item_id: string | null;
  /** The client: picked in the app, or filled in from the job / task by the activity route. */
  contact_id: string | null;
  domain: string;
  path: string | null;
  title: string | null;
  category: SegmentCategory;
  started_at: string;
  ended_at: string;
  active_seconds: number;
  idle_seconds: number;
  /** Mouse-button presses in the portal tab during the segment. Count only. */
  clicks: number;
}

export const MAX_CLICKS_PER_SECOND = 10;

export type SegmentCheck = { ok: true; row: ActivityRow } | { ok: false; id: string | null; error: string };

function int(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
}

function time(v: unknown): number | null {
  if (typeof v !== "string" || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

export function cleanPath(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  let p = v.split(/[?#]/)[0];
  if (!p.startsWith("/")) p = "/" + p;
  return maskSensitive(p).slice(0, 500);
}

export interface SegmentOptions {
  /**
   * Chrome extension (docs/workspace.md §11): sites outside the portal and
   * work lists are stored as domain "other" with no name, and there are
   * no clicks and no "Open in Chrome" events.
   */
  workOnly?: boolean;
}

/** What a non-work site becomes for the Chrome extension. */
export const OTHER_SITE = "other";

export function checkSegment(raw: unknown, now: number, rules: CategoryRules = DEFAULT_RULES, opts: SegmentOptions = {}): SegmentCheck {
  if (!raw || typeof raw !== "object") return { ok: false, id: null, error: "not an object" };
  const s = raw as Record<string, unknown>;
  const id = typeof s.id === "string" && UUID_RE.test(s.id) ? s.id.toLowerCase() : null;
  if (!id) return { ok: false, id: null, error: "id must be a UUID" };
  const fail = (error: string): SegmentCheck => ({ ok: false, id, error });

  const started = time(s.started_at);
  const ended = time(s.ended_at);
  if (started === null || ended === null) return fail("started_at / ended_at must be ISO times");
  if (ended < started) return fail("ended_at is before started_at");
  if (ended > now + FUTURE_SLACK_MS) return fail("ended_at is in the future");
  if (started < now - MAX_AGE_MS) return fail("older than 30 days");
  const span = Math.round((ended - started) / 1000);
  if (span > MAX_SEGMENT_SECONDS) return fail("longer than 24 hours");

  const active = int(s.active_seconds);
  const idle = int(s.idle_seconds);
  if (active === null || idle === null) return fail("active_seconds / idle_seconds must be whole numbers");
  // A little slack for rounding on the app's side.
  if (active + idle > span + 60) return fail("more seconds than the segment lasted");

  let clicks = 0;
  if (s.clicks !== undefined && s.clicks !== null) {
    const c = int(s.clicks);
    if (c === null) return fail("clicks must be a whole number");
    clicks = Math.min(c, Math.max(span, 1) * MAX_CLICKS_PER_SECOND);
  }

  const optId = (v: unknown): string | null | false => {
    if (v === undefined || v === null || v === "") return null;
    if (typeof v !== "string" || !UUID_RE.test(v)) return false;
    return v.toLowerCase();
  };
  const jobId = optId(s.job_id);
  if (jobId === false) return fail("job_id must be a UUID");
  const taskId = optId(s.action_item_id);
  if (taskId === false) return fail("action_item_id must be a UUID");
  const contactId = optId(s.contact_id);
  if (contactId === false) return fail("contact_id must be a UUID");

  const base = {
    id,
    job_id: jobId,
    action_item_id: taskId,
    contact_id: contactId,
    started_at: new Date(started).toISOString(),
    ended_at: new Date(ended).toISOString(),
  };

  if (s.category === "break") {
    // Duration only: no site, no job.
    return {
      ok: true,
      row: { ...base, job_id: null, action_item_id: null, contact_id: null, domain: "break", path: null, title: null, category: "break", active_seconds: Math.min(active + idle, span), idle_seconds: 0, clicks: 0 },
    };
  }

  const domain = typeof s.domain === "string" ? s.domain.trim().toLowerCase().replace(/\.$/, "") : "";
  if (!domain || domain.length > 253 || !DOMAIN_RE.test(domain)) return fail("domain is not a host name");

  const byRules = categorize(domain, rules);
  if (opts.workOnly && byRules !== "portal" && byRules !== "work") {
    return {
      ok: true,
      row: { ...base, domain: OTHER_SITE, path: null, title: null, category: "other", active_seconds: active, idle_seconds: idle, clicks: 0 },
    };
  }
  const category: SegmentCategory = s.category === "external" && !opts.workOnly ? "external" : byRules;
  const portal = byRules === "portal";
  return {
    ok: true,
    row: {
      ...base,
      domain,
      path: portal ? cleanPath(s.path) : null,
      title: portal ? cleanTitle(typeof s.title === "string" ? s.title : null, "portal") : null,
      category,
      active_seconds: active,
      idle_seconds: idle,
      clicks: s.category === "external" || opts.workOnly ? 0 : clicks,
    },
  };
}
