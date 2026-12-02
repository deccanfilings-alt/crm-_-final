-- UNDO for 084_integration_inbox_events.sql
-- Removes the bridge inbox (the record of which website events were
-- already applied) and the two job columns for the website service.
--
-- ⚠️ After this, a website event retried later would be applied again
-- (jobs themselves can't be duplicated: one job per order item is
-- enforced by migration 082). The job service id / category values
-- are lost. Back up first (node scripts/backup-prod.ts).
--
-- With the inbox gone the webhook answers 503 not_ready to v1 events,
-- so the website keeps them in its outbox until 084 is applied again.

BEGIN;
ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_service_category_len;
ALTER TABLE public.jobs DROP COLUMN IF EXISTS service_category;
ALTER TABLE public.jobs DROP COLUMN IF EXISTS service_id;
DROP TABLE IF EXISTS public.integration_inbox_events;
COMMIT;
