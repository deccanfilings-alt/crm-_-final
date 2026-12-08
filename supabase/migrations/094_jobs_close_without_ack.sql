-- 094: close a job without an acknowledgement, with a reason
-- (docs/work-assignment.md, "Close without acknowledgement").
--
-- Some services (US Accounting, bookkeeping, advice) never get a
-- government acknowledgement. A Team Leader or owner may close such a job
-- by giving a reason; it is kept on the job and in its history.
-- The rule "a closed job has its acknowledgement on file" stays, with one
-- exception: a recorded reason.
--
-- Additive: two nullable columns, and the check constraint relaxed to
-- allow the recorded reason. Undo: supabase/undo/094_jobs_close_without_ack.undo.sql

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

COMMENT ON COLUMN public.jobs.ack_waived_reason IS
  'Why the job was closed without an acknowledgement file (Team Leader or owner). NULL = not waived.';
COMMENT ON COLUMN public.jobs.ack_waived_by IS
  'Who closed it without an acknowledgement (profiles.user_id; no FK, kept if they leave).';

NOTIFY pgrst, 'reload schema';
