-- UNDO for 108_archive_leftover_tables.sql. Moves the 19 tables back to
-- public (rows and all) and re-adds the three bot columns on conversations
-- (empty: they were empty when dropped).

BEGIN;

ALTER TABLE IF EXISTS archive.account_snapshots SET SCHEMA public;
ALTER TABLE IF EXISTS archive.appointments SET SCHEMA public;
ALTER TABLE IF EXISTS archive.bot_edges SET SCHEMA public;
ALTER TABLE IF EXISTS archive.bot_nodes SET SCHEMA public;
ALTER TABLE IF EXISTS archive.bots SET SCHEMA public;
ALTER TABLE IF EXISTS archive.calendars SET SCHEMA public;
ALTER TABLE IF EXISTS archive.course_lessons SET SCHEMA public;
ALTER TABLE IF EXISTS archive.courses SET SCHEMA public;
ALTER TABLE IF EXISTS archive.form_submissions SET SCHEMA public;
ALTER TABLE IF EXISTS archive.forms SET SCHEMA public;
ALTER TABLE IF EXISTS archive.funnel_analytics SET SCHEMA public;
ALTER TABLE IF EXISTS archive.funnel_step_products SET SCHEMA public;
ALTER TABLE IF EXISTS archive.funnel_steps SET SCHEMA public;
ALTER TABLE IF EXISTS archive.funnels SET SCHEMA public;
ALTER TABLE IF EXISTS archive.reviews SET SCHEMA public;
ALTER TABLE IF EXISTS archive.task_notifications SET SCHEMA public;
ALTER TABLE IF EXISTS archive.workflow_executions SET SCHEMA public;
ALTER TABLE IF EXISTS archive.workflow_step_logs SET SCHEMA public;
ALTER TABLE IF EXISTS archive.workflows SET SCHEMA public;

ALTER TABLE conversations ADD COLUMN IF NOT EXISTS active_bot_id UUID REFERENCES bots(id) ON DELETE SET NULL;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS current_bot_node_id UUID REFERENCES bot_nodes(id) ON DELETE SET NULL;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS bot_status TEXT NOT NULL DEFAULT 'inactive' CHECK (bot_status IN ('inactive', 'active', 'paused'));

COMMIT;

NOTIFY pgrst, 'reload schema';
