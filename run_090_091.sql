-- RUN 090 + 091 (click counts, then tracking owner-only). Not an undo file.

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

-- 091: Workspace tracking is visible to owners only.
--
-- Before: staff could read their own workspace_activity / workspace_devices
-- rows, and Team Leaders (admin) everyone's. Now: owners read everyone's
-- activity; nobody else reads any activity, their own included. Devices:
-- everyone still reads their own (to pair and revoke); only owners read
-- everyone's (last seen is tracking data).
--
-- No data changes: only the two SELECT policies are replaced.
-- The app writes through the service role, which RLS doesn't affect.
-- Undo: supabase/undo/091_workspace_owner_only.undo.sql

BEGIN;

DROP POLICY IF EXISTS workspace_activity_select ON public.workspace_activity;
CREATE POLICY workspace_activity_select ON public.workspace_activity FOR SELECT
  USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS workspace_devices_select ON public.workspace_devices;
CREATE POLICY workspace_devices_select ON public.workspace_devices FOR SELECT
  USING (
    (user_id = auth.uid() AND is_account_member(account_id))
    OR is_account_member(account_id, 'owner')
  );

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verify: clicks_column 1, clicks_check 1, and both policy texts mention 'owner' (not 'admin').
SELECT
  (SELECT count(*) FROM information_schema.columns
     WHERE table_name = 'workspace_activity' AND column_name = 'clicks') AS clicks_column,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'workspace_activity_clicks_check') AS clicks_check,
  (SELECT count(*) FROM workspace_activity) AS activity_rows,
  (SELECT qual FROM pg_policies WHERE policyname = 'workspace_activity_select') AS activity_rule,
  (SELECT qual FROM pg_policies WHERE policyname = 'workspace_devices_select') AS devices_rule;
