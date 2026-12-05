-- UNDO 091: back to the 087 rules (staff read their own activity,
-- Team Leaders / owners read everyone's). No data changes.

BEGIN;

DROP POLICY IF EXISTS workspace_activity_select ON public.workspace_activity;
CREATE POLICY workspace_activity_select ON public.workspace_activity FOR SELECT
  USING (
    (user_id = auth.uid() AND is_account_member(account_id))
    OR is_account_member(account_id, 'admin')
  );

DROP POLICY IF EXISTS workspace_devices_select ON public.workspace_devices;
CREATE POLICY workspace_devices_select ON public.workspace_devices FOR SELECT
  USING (
    (user_id = auth.uid() AND is_account_member(account_id))
    OR is_account_member(account_id, 'admin')
  );

COMMIT;

NOTIFY pgrst, 'reload schema';
