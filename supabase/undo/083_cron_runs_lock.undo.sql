-- UNDO for 083_cron_runs_lock.sql
-- Removes the cron lock table and its two functions. Only the run log
-- (cron_runs) is lost; no CRM data is touched.
--
-- With the lock gone, the scheduler skips every job ("lock unavailable")
-- until 083 is applied again. That is safe: nothing runs twice.

BEGIN;
DROP FUNCTION IF EXISTS public.cron_finish_run(UUID, INTEGER, INTEGER, TEXT);
DROP FUNCTION IF EXISTS public.cron_claim_run(TEXT, TIMESTAMPTZ, TEXT, INTEGER);
DROP TABLE IF EXISTS public.cron_runs;
COMMIT;
