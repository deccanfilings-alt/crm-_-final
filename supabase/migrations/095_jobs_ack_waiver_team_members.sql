-- 095: Team Members may also close a job without an acknowledgement, with a
-- reason (docs/work-assignment.md, "Close without acknowledgement").
-- 094's guard allowed Team Leaders and owners only; now any Team Member and
-- up. Viewers still can't. The reason stays required (constraint
-- jobs_ack_waived_reason_len and the API).
--
-- Only the guard function changes; the trigger from 094 keeps calling it.
-- Undo: supabase/undo/095_jobs_ack_waiver_team_members.undo.sql

CREATE OR REPLACE FUNCTION public.jobs_ack_waiver_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.ack_waived_reason IS DISTINCT FROM OLD.ack_waived_reason
     OR NEW.ack_waived_by IS DISTINCT FROM OLD.ack_waived_by THEN
    IF auth.uid() IS NOT NULL AND NOT is_account_member(NEW.account_id, 'agent') THEN
      RAISE EXCEPTION 'Viewers cannot close a job without an acknowledgement'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.jobs_ack_waiver_guard() FROM PUBLIC, anon, authenticated;

COMMENT ON COLUMN public.jobs.ack_waived_reason IS
  'Why the job was closed without an acknowledgement file (Team Member or above). NULL = not waived.';
