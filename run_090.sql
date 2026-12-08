-- 090: Workspace click counts.
--
-- The Workspace app counts mouse-button presses in portal tabs, per
-- activity segment: the NUMBER only. Never where on the screen, which
-- element, or any text (docs/workspace.md section 4).
-- Older app versions don't send it: those rows stay 0.
--
-- Additive: one column with a default. Undo:
-- supabase/undo/090_workspace_click_counts.undo.sql

BEGIN;

ALTER TABLE workspace_activity
  ADD COLUMN IF NOT EXISTS clicks INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workspace_activity_clicks_check') THEN
    ALTER TABLE workspace_activity
      ADD CONSTRAINT workspace_activity_clicks_check CHECK (clicks >= 0);
  END IF;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verify (should show: clicks_column 1, clicks_check 1, and the current row count)
SELECT
  (SELECT count(*) FROM information_schema.columns
     WHERE table_name = 'workspace_activity' AND column_name = 'clicks') AS clicks_column,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'workspace_activity_clicks_check') AS clicks_check,
  (SELECT count(*) FROM workspace_activity) AS activity_rows;
