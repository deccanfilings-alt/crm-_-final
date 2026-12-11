-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 101 (pre-orders on jobs). Not an undo file.

-- 101: pre-orders. Work often starts before the client pays, so a job can
-- exist before payment and show where its money stands (docs/work-assignment.md,
-- "Pre-orders").
--
--   jobs.payment_status  'unpaid' = pre-order, not paid yet; 'paid' = paid
--                        outside an invoice (cash receipt etc.); NULL = paid
--                        (website orders, and every job from before this).
--   jobs.quotation_id    the quotation the job was started from ("Start work").
--   jobs.invoice_id      the invoice that bills it. When linked, the invoice's
--                        own status (unpaid / partially_paid / paid) is what the
--                        CRM shows, so payments recorded in Billing show on the job.
--
-- Additive: three nullable columns, two indexes. Existing jobs are unchanged
-- (NULL = paid). Writes follow the jobs table's existing rules (Team Member+).
-- Undo: supabase/undo/101_job_pre_orders.undo.sql

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS payment_status TEXT,
  ADD COLUMN IF NOT EXISTS quotation_id UUID REFERENCES public.quotations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS invoice_id   UUID REFERENCES public.invoices(id)   ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_payment_status_check') THEN
    ALTER TABLE public.jobs
      ADD CONSTRAINT jobs_payment_status_check
      CHECK (payment_status IS NULL OR payment_status IN ('unpaid', 'paid'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_jobs_quotation ON public.jobs (quotation_id) WHERE quotation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_jobs_invoice   ON public.jobs (invoice_id)   WHERE invoice_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';

-- Check (expect: new_columns 3, payment_check 1, jobs = your job count, unpaid_jobs 0)
SELECT
  (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'jobs'
       AND column_name IN ('payment_status', 'quotation_id', 'invoice_id')) AS new_columns,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'jobs_payment_status_check') AS payment_check,
  (SELECT count(*) FROM public.jobs)                                          AS jobs,
  (SELECT count(*) FROM public.jobs WHERE payment_status = 'unpaid')          AS unpaid_jobs;
