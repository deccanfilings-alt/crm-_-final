-- UNDO for 094_jobs_close_without_ack.sql.
-- Jobs closed without an acknowledgement would break the old rule, so they
-- are moved back to "Filed" first (their history keeps the close and its
-- reason). Check how many first:
--   SELECT id, service_name, ack_waived_reason FROM public.jobs
--   WHERE stage = 'closed' AND ack_file_path IS NULL;

UPDATE public.jobs
   SET stage = 'filed', closed_at = NULL
 WHERE stage = 'closed' AND ack_file_path IS NULL;

DROP TRIGGER IF EXISTS trg_jobs_ack_waiver_guard ON public.jobs;
DROP FUNCTION IF EXISTS public.jobs_ack_waiver_guard();

ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_closed_needs_ack;
ALTER TABLE public.jobs
  ADD CONSTRAINT jobs_closed_needs_ack CHECK (stage <> 'closed' OR ack_file_path IS NOT NULL);
ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_ack_waived_reason_len;
ALTER TABLE public.jobs DROP COLUMN IF EXISTS ack_waived_by;
ALTER TABLE public.jobs DROP COLUMN IF EXISTS ack_waived_reason;

NOTIFY pgrst, 'reload schema';
