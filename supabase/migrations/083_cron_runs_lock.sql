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
