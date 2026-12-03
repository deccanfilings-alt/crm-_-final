-- UNDO for 085_integration_outbox.sql
-- Removes the CRM -> website outbox.
--
-- ⚠️ Changes still waiting in the outbox are lost: the website keeps its
-- current item status until a job is changed again (the nightly check
-- will flag the difference). Back up first (node scripts/backup-prod.ts).
--
-- With the table gone, job changes still save; sending to the website
-- just logs "outbox unavailable" and the job shows "Sync failed".

BEGIN;
DROP TABLE IF EXISTS public.integration_outbox;
COMMIT;
