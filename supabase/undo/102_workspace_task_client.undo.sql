-- UNDO 102: activity rows lose which task / client they were for. Time stays.
DROP INDEX IF EXISTS public.idx_workspace_activity_contact;
DROP INDEX IF EXISTS public.idx_workspace_activity_task;
ALTER TABLE public.workspace_activity
  DROP COLUMN IF EXISTS contact_id,
  DROP COLUMN IF EXISTS action_item_id;
NOTIFY pgrst, 'reload schema';
