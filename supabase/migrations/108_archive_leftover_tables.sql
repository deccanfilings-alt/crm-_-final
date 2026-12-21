-- 108: move 19 unused leftover tables out of the CRM (21 Dec 2026).
--
-- Audit (run_audit_4/5/6, 21 Dec 2026): these 19 tables are not created by
-- our migrations (template leftovers, plus the bots tables 026 meant to drop),
-- no code, view or function uses them, and they hold only 5 test rows.
-- They are MOVED to schema "archive", not dropped: the API (public schema)
-- no longer sees them, and the undo moves them back unchanged.
-- Also drops the three dead bot columns on conversations (unused since
-- Flows replaced bots in 026). Stops with an error, changing nothing, if
-- any conversation still uses them. No code change needed.
-- Undo: supabase/undo/108_archive_leftover_tables.undo.sql

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM conversations
             WHERE active_bot_id IS NOT NULL OR current_bot_node_id IS NOT NULL
                OR bot_status <> 'inactive') THEN
    RAISE EXCEPTION '108 stopped: some conversations still use the old bot columns. Nothing changed.';
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS archive;
REVOKE ALL ON SCHEMA archive FROM PUBLIC, anon, authenticated;

ALTER TABLE conversations
  DROP COLUMN IF EXISTS active_bot_id,
  DROP COLUMN IF EXISTS current_bot_node_id,
  DROP COLUMN IF EXISTS bot_status;

ALTER TABLE IF EXISTS public.account_snapshots SET SCHEMA archive;
ALTER TABLE IF EXISTS public.appointments SET SCHEMA archive;
ALTER TABLE IF EXISTS public.bot_edges SET SCHEMA archive;
ALTER TABLE IF EXISTS public.bot_nodes SET SCHEMA archive;
ALTER TABLE IF EXISTS public.bots SET SCHEMA archive;
ALTER TABLE IF EXISTS public.calendars SET SCHEMA archive;
ALTER TABLE IF EXISTS public.course_lessons SET SCHEMA archive;
ALTER TABLE IF EXISTS public.courses SET SCHEMA archive;
ALTER TABLE IF EXISTS public.form_submissions SET SCHEMA archive;
ALTER TABLE IF EXISTS public.forms SET SCHEMA archive;
ALTER TABLE IF EXISTS public.funnel_analytics SET SCHEMA archive;
ALTER TABLE IF EXISTS public.funnel_step_products SET SCHEMA archive;
ALTER TABLE IF EXISTS public.funnel_steps SET SCHEMA archive;
ALTER TABLE IF EXISTS public.funnels SET SCHEMA archive;
ALTER TABLE IF EXISTS public.reviews SET SCHEMA archive;
ALTER TABLE IF EXISTS public.task_notifications SET SCHEMA archive;
ALTER TABLE IF EXISTS public.workflow_executions SET SCHEMA archive;
ALTER TABLE IF EXISTS public.workflow_step_logs SET SCHEMA archive;
ALTER TABLE IF EXISTS public.workflows SET SCHEMA archive;

COMMIT;

NOTIFY pgrst, 'reload schema';
