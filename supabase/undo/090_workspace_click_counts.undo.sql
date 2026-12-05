-- Undo 090: removes the click counts (time, sites and jobs are kept).
BEGIN;

ALTER TABLE workspace_activity DROP CONSTRAINT IF EXISTS workspace_activity_clicks_check;
ALTER TABLE workspace_activity DROP COLUMN IF EXISTS clicks;

COMMIT;

NOTIFY pgrst, 'reload schema';
