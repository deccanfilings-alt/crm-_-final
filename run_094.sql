-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 094. Not an undo file.

-- 094: close a job without an acknowledgement, with a reason
-- (docs/work-assignment.md, "Close without acknowledgement").
--
-- Some services (US Accounting, bookkeeping, advice) never get a
-- government acknowledgement. A Team Leader or owner may close such a job
-- by giving a reason; it is kept on the job and in its history.
-- The rule "a closed job has its acknowledgement on file" stays, with one
-- exception: a recorded reason.
--
-- Additive: two nullable columns, a guard trigger (Team Leaders+ only), and
-- the check constraint relaxed to allow the recorded reason. Undo: supabase/undo/094_jobs_close_without_ack.undo.sql

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS ack_waived_reason TEXT,
  ADD COLUMN IF NOT EXISTS ack_waived_by     UUID;

ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_ack_waived_reason_len;
ALTER TABLE public.jobs
  ADD CONSTRAINT jobs_ack_waived_reason_len
  CHECK (ack_waived_reason IS NULL OR length(ack_waived_reason) BETWEEN 1 AND 500);

ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_closed_needs_ack;
ALTER TABLE public.jobs
  ADD CONSTRAINT jobs_closed_needs_ack
  CHECK (stage <> 'closed' OR ack_file_path IS NOT NULL OR ack_waived_reason IS NOT NULL);

-- Only Team Leaders and owners may record (or change) the reason. The API
-- checks this too; the trigger stops a direct database call from a staff
-- login. Server-side work (no signed-in user) is allowed.
CREATE OR REPLACE FUNCTION public.jobs_ack_waiver_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.ack_waived_reason IS DISTINCT FROM OLD.ack_waived_reason
     OR NEW.ack_waived_by IS DISTINCT FROM OLD.ack_waived_by THEN
    IF auth.uid() IS NOT NULL AND NOT is_account_member(NEW.account_id, 'admin') THEN
      RAISE EXCEPTION 'Only Team Leaders and owners can close a job without an acknowledgement'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.jobs_ack_waiver_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_jobs_ack_waiver_guard ON public.jobs;
CREATE TRIGGER trg_jobs_ack_waiver_guard
  BEFORE UPDATE OF ack_waived_reason, ack_waived_by ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.jobs_ack_waiver_guard();

COMMENT ON COLUMN public.jobs.ack_waived_reason IS
  'Why the job was closed without an acknowledgement file (Team Leader or owner). NULL = not waived.';
COMMENT ON COLUMN public.jobs.ack_waived_by IS
  'Who closed it without an acknowledgement (profiles.user_id; no FK, kept if they leave).';

NOTIFY pgrst, 'reload schema';

-- Verification: expect new_columns 2, rule_allows_reason true, guard_trigger 1, jobs_closed_without_file 0.
SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'jobs'
     AND column_name IN ('ack_waived_reason', 'ack_waived_by')) AS new_columns,
  (SELECT pg_get_constraintdef(oid) LIKE '%ack_waived_reason%' FROM pg_constraint
     WHERE conname = 'jobs_closed_needs_ack') AS rule_allows_reason,
  (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_jobs_ack_waiver_guard') AS guard_trigger,
  (SELECT count(*) FROM public.jobs WHERE stage = 'closed' AND ack_file_path IS NULL) AS jobs_closed_without_file;
