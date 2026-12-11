-- UNDO 101: removes pre-order fields from jobs. Jobs stay; which ones were
-- unpaid and which quotation / invoice they came from is lost.
DROP INDEX IF EXISTS public.idx_jobs_invoice;
DROP INDEX IF EXISTS public.idx_jobs_quotation;
ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_payment_status_check;
ALTER TABLE public.jobs
  DROP COLUMN IF EXISTS invoice_id,
  DROP COLUMN IF EXISTS quotation_id,
  DROP COLUMN IF EXISTS payment_status;
NOTIFY pgrst, 'reload schema';
