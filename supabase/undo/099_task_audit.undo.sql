-- UNDO 099: removes the "Audited" tick from tasks (who/when audited is lost).
DROP TRIGGER IF EXISTS trg_action_items_guard_audit ON public.action_items;
DROP FUNCTION IF EXISTS public.action_items_guard_audit();
DROP INDEX IF EXISTS public.idx_action_items_audit;
ALTER TABLE public.action_items
  DROP COLUMN IF EXISTS audited_by,
  DROP COLUMN IF EXISTS audited_at;
NOTIFY pgrst, 'reload schema';
