-- Run ONCE in the Supabase SQL Editor of project snbziflfpatsizeuvplo (production).
-- 083 + 084 + 085 in one transaction, then reload the API schema and verify.
-- Safe to re-run. Undo files: supabase/undo/083..085. Paste the WHOLE file, select nothing, press Run.

BEGIN;

-- >>>>> 083_cron_runs_lock.sql
-- 083: Cross-process lock for the in-process cron scheduler.
--
-- If Hostinger runs more than one app process, each process runs the
-- scheduler (src/instrumentation.ts). Without a shared lock a due job
-- would run once per process (e.g. the 09:00 digest sent twice).
--
-- Every run is claimed here first:
--   - one claim per (job, minute): the first process wins, others skip;
--   - no claim while another run of the same job is still in progress
--     (a run unfinished after p_timeout_seconds counts as dead);
--   - rows older than 30 days are cleaned up as claims are made.
--
-- Only the service role (the server) can use the table and functions.
-- The app skips a run when it can't claim it, so the code is safe to
-- deploy before this migration.
--
-- Additive only. Safe to re-run. Undo: supabase/undo/083_cron_runs_lock.undo.sql

CREATE TABLE IF NOT EXISTS public.cron_runs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job          TEXT NOT NULL,
  slot         TIMESTAMPTZ NOT NULL,
  holder       TEXT NOT NULL,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ,
  status       INTEGER,
  duration_ms  INTEGER,
  error        TEXT,
  CONSTRAINT cron_runs_job_slot_key UNIQUE (job, slot),
  CONSTRAINT cron_runs_job_len CHECK (length(job) BETWEEN 1 AND 200)
);

CREATE INDEX IF NOT EXISTS idx_cron_runs_job_started ON public.cron_runs (job, started_at DESC);

-- RLS on with no policies: invisible to anon/authenticated. The service
-- role bypasses RLS.
ALTER TABLE public.cron_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cron_runs FROM PUBLIC, anon, authenticated;

-- Claim one run. Returns the run id, or NULL if this minute's run is
-- already claimed or another run of the job is still in progress.
CREATE OR REPLACE FUNCTION public.cron_claim_run(
  p_job TEXT,
  p_slot TIMESTAMPTZ,
  p_holder TEXT,
  p_timeout_seconds INTEGER DEFAULT 600
) RETURNS UUID
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  -- Serialise claims for the same job so the checks below can't race.
  PERFORM pg_advisory_xact_lock(hashtext('cron_runs:' || p_job));

  DELETE FROM public.cron_runs
  WHERE job = p_job AND started_at < now() - interval '30 days';

  IF EXISTS (
    SELECT 1 FROM public.cron_runs
    WHERE job = p_job
      AND finished_at IS NULL
      AND started_at > now() - make_interval(secs => greatest(p_timeout_seconds, 60))
  ) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.cron_runs (job, slot, holder)
  VALUES (p_job, date_trunc('minute', p_slot), left(p_holder, 200))
  ON CONFLICT (job, slot) DO NOTHING
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- Record how a claimed run ended.
CREATE OR REPLACE FUNCTION public.cron_finish_run(
  p_id UUID,
  p_status INTEGER,
  p_duration_ms INTEGER,
  p_error TEXT DEFAULT NULL
) RETURNS VOID
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE public.cron_runs
  SET finished_at = now(),
      status = p_status,
      duration_ms = p_duration_ms,
      error = left(p_error, 500)
  WHERE id = p_id AND finished_at IS NULL;
$$;

-- Functions are executable by PUBLIC by default; restrict to the server.
REVOKE ALL ON FUNCTION public.cron_claim_run(TEXT, TIMESTAMPTZ, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cron_finish_run(UUID, INTEGER, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cron_claim_run(TEXT, TIMESTAMPTZ, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.cron_finish_run(UUID, INTEGER, INTEGER, TEXT) TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cron_runs TO service_role;

-- >>>>> 084_integration_inbox_events.sql
-- 084: Website -> CRM bridge, phase 2 (docs/bridge-events.md).
--
-- 1. integration_inbox_events: every website event the CRM has seen,
--    keyed by event_id, so a retried or doubled event is applied once.
--    A row is claimed as 'processing' before the event is applied and
--    finished as 'processed' / 'ignored'; a failed attempt is marked
--    'failed' so the next retry can take it over.
-- 2. jobs.service_id / jobs.service_category: the website service the
--    job is for (carried by order_paid).
--
-- Only the service role (the webhook) uses the inbox table.
-- Additive only. Safe to re-run. Undo: supabase/undo/084_integration_inbox_events.undo.sql

CREATE TABLE IF NOT EXISTS public.integration_inbox_events (
  event_id      UUID PRIMARY KEY,
  source        TEXT NOT NULL DEFAULT 'website',
  event_type    TEXT NOT NULL,
  order_id      TEXT,
  payload_hash  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'processing',
  result        JSONB,
  error         TEXT,
  attempts      INTEGER NOT NULL DEFAULT 1,
  received_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at  TIMESTAMPTZ,
  CONSTRAINT integration_inbox_status_check
    CHECK (status IN ('processing', 'processed', 'ignored', 'failed')),
  CONSTRAINT integration_inbox_event_type_len CHECK (length(event_type) BETWEEN 1 AND 64),
  CONSTRAINT integration_inbox_hash_len CHECK (length(payload_hash) = 64)
);

CREATE INDEX IF NOT EXISTS idx_integration_inbox_order
  ON public.integration_inbox_events (order_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_inbox_status
  ON public.integration_inbox_events (status, updated_at);

ALTER TABLE public.integration_inbox_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_inbox_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.integration_inbox_events TO service_role;

ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS service_id INTEGER;
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS service_category TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_service_category_len') THEN
    ALTER TABLE public.jobs
      ADD CONSTRAINT jobs_service_category_len
      CHECK (service_category IS NULL OR length(service_category) BETWEEN 1 AND 100);
  END IF;
END $$;

-- >>>>> 085_integration_outbox.sql
-- 085: CRM -> website bridge, phases 3-4 (docs/bridge-events.md §12).
--
-- integration_outbox: every call the CRM owes the website (an item
-- status change, an acknowledgement upload). A row is written when staff
-- change a job and delivered right after, then retried with backoff
-- until the website accepts it (or it fails for good). Retries reuse the
-- row's event_id, so the website applies each change once.
--
-- Only the service role uses this table; staff see the outcome on the
-- job (jobs.last_website_status / last_synced_at / sync_error, from 082).
-- Additive only. Safe to re-run. Undo: supabase/undo/085_integration_outbox.undo.sql

CREATE TABLE IF NOT EXISTS public.integration_outbox (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id         UUID NOT NULL UNIQUE,
  account_id       UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  job_id           UUID REFERENCES public.jobs(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL,
  payload          JSONB NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending',
  attempts         INTEGER NOT NULL DEFAULT 0,
  next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until     TIMESTAMPTZ,
  last_error       TEXT,
  result           JSONB,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at          TIMESTAMPTZ,
  CONSTRAINT integration_outbox_kind_check CHECK (kind IN ('item_status', 'acknowledgement')),
  CONSTRAINT integration_outbox_status_check CHECK (status IN ('pending', 'sending', 'sent', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_integration_outbox_due
  ON public.integration_outbox (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_integration_outbox_job
  ON public.integration_outbox (job_id, created_at);

ALTER TABLE public.integration_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.integration_outbox TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verify: every column must be filled in / true.
select exists (select 1 from public.accounts where id = '55b1728f-b476-436e-9bee-755ea3959ecc') as is_production,
       to_regclass('public.jobs')                     as jobs_082,
       to_regclass('public.cron_runs')                as lock_083,
       to_regclass('public.integration_inbox_events') as inbox_084,
       to_regclass('public.integration_outbox')       as outbox_085,
       exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'jobs' and column_name = 'service_id') as jobs_cols_084;
