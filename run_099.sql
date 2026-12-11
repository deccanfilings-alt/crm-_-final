-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 099 (Audited tick on tasks). Not an undo file.

-- 099: "Audited" tick on tasks (Tasks -> Team -> Audit).
-- A Team Leader or owner ticks each task they have checked; the CRM
-- records who and when. Clearing the tick is allowed (same people).
--
-- Additive: two nullable columns on action_items and one trigger.
-- The trigger is the real guard: only Team Leaders/owners (role admin+)
-- may set or clear the tick, and the time and person are always filled in
-- by the database (now() and the signed-in user), so they can't be faked
-- through the API. Server/system writers (no signed-in user) are trusted,
-- as in action_items_before_write.
-- Undo: supabase/undo/099_task_audit.undo.sql

ALTER TABLE public.action_items
  ADD COLUMN IF NOT EXISTS audited_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS audited_by UUID REFERENCES public.profiles(user_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_action_items_audit
  ON public.action_items (account_id, audited_at);

CREATE OR REPLACE FUNCTION public.action_items_guard_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- New tasks start unaudited.
    NEW.audited_at := NULL;
    NEW.audited_by := NULL;
    RETURN NEW;
  END IF;

  IF NEW.audited_at IS NOT DISTINCT FROM OLD.audited_at
     AND NEW.audited_by IS NOT DISTINCT FROM OLD.audited_by THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN NEW; -- service role (server, cron)
  END IF;

  IF NOT is_account_member(OLD.account_id, 'admin') THEN
    RAISE EXCEPTION 'Only Team Leaders and owners can mark tasks as audited'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.audited_at IS NULL THEN
    NEW.audited_by := NULL;
  ELSE
    NEW.audited_at := NOW();
    NEW.audited_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_action_items_guard_audit ON public.action_items;
CREATE TRIGGER trg_action_items_guard_audit
BEFORE INSERT OR UPDATE ON public.action_items
FOR EACH ROW EXECUTE FUNCTION public.action_items_guard_audit();

NOTIFY pgrst, 'reload schema';

-- Check (expect: audit_columns 2, guard_trigger 1, tasks = your task count, audited_now 0)
SELECT
  (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'action_items'
       AND column_name IN ('audited_at', 'audited_by'))            AS audit_columns,
  (SELECT count(*) FROM pg_trigger
     WHERE tgname = 'trg_action_items_guard_audit')                 AS guard_trigger,
  (SELECT count(*) FROM public.action_items)                        AS tasks,
  (SELECT count(*) FROM public.action_items WHERE audited_at IS NOT NULL) AS audited_now;
