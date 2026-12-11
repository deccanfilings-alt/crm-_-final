-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 105 (linked break). Not an undo file.

-- 105: linked break between the CRM clock and the Workspace app
-- (docs/workspace.md, "Linked break").
-- The app signs in with a device key, not as the person, so it can't call
-- wam_transition() (that uses auth.uid()). This function does the same
-- break steps for a given person, and only the server (service role) may
-- call it, after checking the device key. It can only start or end a
-- break: clocking in and out stay in the CRM.
--
-- Additive: one new function; wam_transition() is unchanged.
-- Undo: supabase/undo/105_wam_app_break.undo.sql

CREATE OR REPLACE FUNCTION wam_app_break(p_user UUID, p_action TEXT)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_shift wam_shifts%ROWTYPE;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM profiles WHERE user_id = p_user) THEN
    RAISE EXCEPTION 'No account' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_shift FROM wam_shifts
   WHERE user_id = p_user AND status <> 'completed'
   FOR UPDATE;

  IF p_action = 'start_break' THEN
    IF NOT FOUND OR v_shift.status <> 'active' THEN
      RAISE EXCEPTION 'You need to be working to take a break' USING ERRCODE = '22023';
    END IF;
    INSERT INTO wam_breaks (shift_id, account_id, user_id, started_at)
    VALUES (v_shift.id, v_shift.account_id, p_user, v_now);
    UPDATE wam_shifts SET status = 'paused' WHERE id = v_shift.id
    RETURNING * INTO v_shift;

  ELSIF p_action = 'resume' THEN
    IF NOT FOUND OR v_shift.status <> 'paused' THEN
      RAISE EXCEPTION 'You are not on a break' USING ERRCODE = '22023';
    END IF;
    UPDATE wam_breaks SET ended_at = v_now
     WHERE shift_id = v_shift.id AND ended_at IS NULL;
    UPDATE wam_shifts SET status = 'active' WHERE id = v_shift.id
    RETURNING * INTO v_shift;

  ELSE
    RAISE EXCEPTION 'Only start_break or resume' USING ERRCODE = '22023';
  END IF;

  RETURN row_to_json(v_shift);
END;
$$;

REVOKE ALL ON FUNCTION wam_app_break(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION wam_app_break(UUID, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';

-- Check (expect: function_exists 1, staff_can_call false, server_can_call true)
SELECT
  (SELECT count(*) FROM pg_proc WHERE proname = 'wam_app_break')                       AS function_exists,
  has_function_privilege('authenticated', 'wam_app_break(uuid, text)', 'EXECUTE')       AS staff_can_call,
  has_function_privilege('service_role', 'wam_app_break(uuid, text)', 'EXECUTE')        AS server_can_call;
