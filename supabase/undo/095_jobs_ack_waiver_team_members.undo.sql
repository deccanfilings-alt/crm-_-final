-- UNDO 095: back to 094 (only Team Leaders and owners may close without an acknowledgement).
-- Jobs already closed this way stay closed; their reasons are kept.

CREATE OR REPLACE FUNCTION public.jobs_ack_waiver_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.ack_waived_reason IS DISTINCT FROM OLD.ack_waived_reason
     OR NEW.ack_waived_by IS DISTINCT FROM OLD.ack_waived_by THEN
    IF auth.uid() IS NOT NULL AND NOT is_account_member(NEW.account_id, 'admin') THEN
      RAISE EXCEPTION 'Only Team Leaders and owners can close a job without an acknowledgement'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.jobs_ack_waiver_guard() FROM PUBLIC, anon, authenticated;

COMMENT ON COLUMN public.jobs.ack_waived_reason IS
  'Why the job was closed without an acknowledgement file (Team Leader or owner). NULL = not waived.';
