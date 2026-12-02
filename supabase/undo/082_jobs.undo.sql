-- UNDO for 082_jobs.sql (already applied to production on 2 Dec 2026)
-- Removes the jobs feature's tables, column, bucket and policies.
--
-- ⚠️ This deletes every job, its history and the link from tasks to jobs.
-- Back up first (node scripts/backup-prod.ts). Check how much would be
-- lost before running:
--   SELECT (SELECT count(*) FROM public.jobs) AS jobs,
--          (SELECT count(*) FROM public.job_events) AS events,
--          (SELECT count(*) FROM storage.objects WHERE bucket_id = 'job-acknowledgements') AS ack_files;
--
-- Supabase refuses to delete a bucket that still has files; remove the
-- acknowledgement files first (Storage page, or the storage API).

BEGIN;

DROP POLICY IF EXISTS "job acks: members read" ON storage.objects;
DROP POLICY IF EXISTS "job acks: agents upload" ON storage.objects;
DELETE FROM storage.buckets WHERE id = 'job-acknowledgements';

DROP INDEX IF EXISTS public.idx_action_items_job;
ALTER TABLE public.action_items DROP COLUMN IF EXISTS job_id;

DROP TABLE IF EXISTS public.job_events;
DROP TABLE IF EXISTS public.jobs;              -- also drops its policies, indexes, trigger
DROP FUNCTION IF EXISTS public.jobs_touch_updated_at();

COMMIT;
