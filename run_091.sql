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

-- Verify: both rows should mention 'owner' and not 'admin'.
SELECT tablename, policyname, qual
FROM pg_policies
WHERE policyname IN ('workspace_activity_select', 'workspace_devices_select')
ORDER BY tablename;
