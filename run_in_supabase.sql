-- ===== Run once in Supabase SQL Editor: 070 + 071 + 072 =====

-- >>>>> 070_co_owners.sql
-- ============================================================
-- 070_co_owners.sql
--
-- Allow more than one Owner per account (co-owners, e.g. founder + CEO).
--
-- Rules:
--   - Only an existing owner can make another member a co-owner.
--   - Nobody can demote or remove an owner except that owner, by
--     stepping down (set_member_role / remove_account_member already
--     refuse to touch owner rows).
--   - An account always keeps at least one owner: the last owner
--     cannot step down.
--   - accounts.owner_user_id stays as the "primary" owner pointer that
--     older code relies on. If the primary owner steps down, it moves
--     to another remaining owner.
--   - Any owner (not only the primary one) may edit bank / UPI details.
--
-- Idempotent — safe to run more than once.
-- ============================================================

-- §1. Make a member a co-owner
CREATE OR REPLACE FUNCTION public.make_co_owner(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role INTO v_caller_account_id, v_caller_role
  FROM profiles WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;
  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only an owner can add a co-owner' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role INTO v_target_account_id, v_target_role
  FROM profiles WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;
  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account' USING ERRCODE = '42501';
  END IF;
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'This member is already an owner' USING ERRCODE = '22023';
  END IF;

  UPDATE profiles SET account_role = 'owner' WHERE user_id = p_user_id;
END;
$$;

ALTER FUNCTION public.make_co_owner(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.make_co_owner(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.make_co_owner(UUID) TO authenticated;

-- §2. An owner steps down to admin (never the last owner)
CREATE OR REPLACE FUNCTION public.step_down_as_owner()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account_id UUID;
  v_role account_role_enum;
  v_other_owner UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role INTO v_account_id, v_role
  FROM profiles WHERE user_id = auth.uid();

  IF v_account_id IS NULL OR v_role <> 'owner' THEN
    RAISE EXCEPTION 'Only an owner can step down' USING ERRCODE = '42501';
  END IF;

  -- Lock the account's owner rows so two owners can't both step down
  -- at the same moment and leave the account with none.
  PERFORM 1 FROM profiles
   WHERE account_id = v_account_id AND account_role = 'owner'
   FOR UPDATE;

  SELECT user_id INTO v_other_owner
  FROM profiles
  WHERE account_id = v_account_id
    AND account_role = 'owner'
    AND user_id <> auth.uid()
  ORDER BY created_at
  LIMIT 1;

  IF v_other_owner IS NULL THEN
    RAISE EXCEPTION 'You are the only owner. Make someone else a co-owner (or transfer ownership) first.'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles SET account_role = 'admin' WHERE user_id = auth.uid();

  UPDATE accounts SET owner_user_id = v_other_owner
  WHERE id = v_account_id AND owner_user_id = auth.uid();
END;
$$;

ALTER FUNCTION public.step_down_as_owner() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.step_down_as_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.step_down_as_owner() TO authenticated;

-- §3. Bank / UPI details: any owner of the account, not only the primary one
CREATE OR REPLACE FUNCTION public.guard_bank_details()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND (NEW.bank_name, NEW.bank_account_no, NEW.bank_ifsc, NEW.bank_beneficiary_name, NEW.upi_id, NEW.upi_qr_url)
         IS DISTINCT FROM
         (OLD.bank_name, OLD.bank_account_no, OLD.bank_ifsc, OLD.bank_beneficiary_name, OLD.upi_id, OLD.upi_qr_url)
     AND NOT EXISTS (
       SELECT 1 FROM profiles p
       WHERE p.user_id = auth.uid()
         AND p.account_id = NEW.account_id
         AND p.account_role = 'owner'
     )
  THEN
    RAISE EXCEPTION 'Only an account owner can change bank or UPI details';
  END IF;
  RETURN NEW;
END $$;

NOTIFY pgrst, 'reload schema';

-- >>>>> 071_document_revisions.sql
-- ============================================================
-- 071_document_revisions.sql
--
-- Editing quotations, proforma invoices and tax invoices after
-- they were sent (client asked for changes).
--
--   - `revision` counts edits made after the document was first sent
--     (0 = never revised). Shown as "Rev 2" in the CRM.
--   - `document_revisions` keeps a snapshot of the document as it was
--     BEFORE each edit (header + line items), with who changed it and
--     when — an audit trail, important for GST tax invoices.
--
-- The app works without this migration (edits still save); it simply
-- won't record revision numbers/history until it is applied.
-- Idempotent — safe to run more than once.
-- ============================================================

ALTER TABLE quotations
  ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS revised_at TIMESTAMPTZ;

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS revised_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS document_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL CHECK (document_type IN ('quotation', 'proforma', 'tax_invoice')),
  document_id UUID NOT NULL,
  -- Revision number of the snapshot (the version that was replaced).
  revision INTEGER NOT NULL,
  snapshot JSONB NOT NULL,
  edited_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_document_revisions_doc
  ON document_revisions(document_id, created_at DESC);

ALTER TABLE document_revisions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS document_revisions_select ON document_revisions;
CREATE POLICY document_revisions_select ON document_revisions FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS document_revisions_insert ON document_revisions;
CREATE POLICY document_revisions_insert ON document_revisions FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
-- No update/delete policies: history is append-only.

NOTIFY pgrst, 'reload schema';

-- >>>>> 072_wam_time_tracking.sql
-- ============================================================
-- 072_wam_time_tracking.sql
--
-- WAM — work attendance: clock in, breaks, clock out.
--
--   wam_shifts  one row per working shift. status:
--                 active    = clocked in and working
--                 paused    = on a break (one open wam_breaks row)
--                 completed = clocked out
--               total_minutes = minutes WORKED (breaks excluded),
--               filled at clock-out. break_minutes likewise.
--   wam_breaks  one row per break inside a shift.
--
-- Integrity: users can only READ through RLS. Every change goes
-- through wam_transition(action), a SECURITY DEFINER function
-- that stamps server time (now()), so nobody can back-date a
-- clock-in from the browser. A user can have at most one open
-- (active/paused) shift — enforced by a partial unique index.
--
-- Visibility: you see your own shifts; owners and Team Leaders
-- (admin) see everyone in the account.
-- Idempotent — safe to run more than once.
-- ============================================================

DO $$ BEGIN
  CREATE TYPE wam_shift_status AS ENUM ('active', 'paused', 'completed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS wam_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  clock_in TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  clock_out TIMESTAMPTZ,
  status wam_shift_status NOT NULL DEFAULT 'active',
  total_minutes INTEGER,
  break_minutes INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (clock_out IS NULL OR clock_out >= clock_in),
  CHECK ((status = 'completed') = (clock_out IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wam_shifts_one_open
  ON wam_shifts(user_id) WHERE status <> 'completed';
CREATE INDEX IF NOT EXISTS idx_wam_shifts_account_day
  ON wam_shifts(account_id, clock_in DESC);
CREATE INDEX IF NOT EXISTS idx_wam_shifts_user
  ON wam_shifts(user_id, clock_in DESC);

CREATE TABLE IF NOT EXISTS wam_breaks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id UUID NOT NULL REFERENCES wam_shifts(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wam_breaks_one_open
  ON wam_breaks(shift_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_wam_breaks_shift ON wam_breaks(shift_id);

ALTER TABLE wam_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE wam_breaks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wam_shifts_select ON wam_shifts;
CREATE POLICY wam_shifts_select ON wam_shifts FOR SELECT
  USING (
    (user_id = auth.uid() AND is_account_member(account_id))
    OR is_account_member(account_id, 'admin')
  );

DROP POLICY IF EXISTS wam_breaks_select ON wam_breaks;
CREATE POLICY wam_breaks_select ON wam_breaks FOR SELECT
  USING (
    (user_id = auth.uid() AND is_account_member(account_id))
    OR is_account_member(account_id, 'admin')
  );
-- No insert/update/delete policies: writes only via wam_transition().

-- ------------------------------------------------------------
-- wam_transition(action) — the whole state machine.
--   clock_in     Clocked Out -> active
--   start_break  active      -> paused   (opens a break)
--   resume       paused      -> active   (closes the break)
--   clock_out    active|paused -> completed (closes any open break,
--                computes total_minutes / break_minutes)
-- Errors: 22023 = action not valid in the current state.
-- Returns the affected shift as JSON.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION wam_transition(p_action TEXT)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_account UUID;
  v_shift wam_shifts%ROWTYPE;
  v_now TIMESTAMPTZ := NOW();
  v_break_secs NUMERIC;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
  END IF;

  SELECT account_id INTO v_account FROM profiles WHERE user_id = v_uid;
  IF v_account IS NULL OR NOT is_account_member(v_account, 'viewer') THEN
    RAISE EXCEPTION 'No account' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_shift FROM wam_shifts
   WHERE user_id = v_uid AND status <> 'completed'
   FOR UPDATE;

  IF p_action = 'clock_in' THEN
    IF FOUND THEN
      RAISE EXCEPTION 'You are already clocked in' USING ERRCODE = '22023';
    END IF;
    INSERT INTO wam_shifts (account_id, user_id, clock_in, status)
    VALUES (v_account, v_uid, v_now, 'active')
    RETURNING * INTO v_shift;

  ELSIF p_action = 'start_break' THEN
    IF NOT FOUND OR v_shift.status <> 'active' THEN
      RAISE EXCEPTION 'You need to be working to take a break' USING ERRCODE = '22023';
    END IF;
    INSERT INTO wam_breaks (shift_id, account_id, user_id, started_at)
    VALUES (v_shift.id, v_shift.account_id, v_uid, v_now);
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

  ELSIF p_action = 'clock_out' THEN
    IF NOT FOUND THEN
      RAISE EXCEPTION 'You are not clocked in' USING ERRCODE = '22023';
    END IF;
    UPDATE wam_breaks SET ended_at = v_now
     WHERE shift_id = v_shift.id AND ended_at IS NULL;
    SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (ended_at - started_at))), 0)
      INTO v_break_secs
      FROM wam_breaks WHERE shift_id = v_shift.id;
    UPDATE wam_shifts
       SET status = 'completed',
           clock_out = v_now,
           break_minutes = FLOOR(v_break_secs / 60),
           total_minutes = GREATEST(0, FLOOR((EXTRACT(EPOCH FROM (v_now - clock_in)) - v_break_secs) / 60))
     WHERE id = v_shift.id
    RETURNING * INTO v_shift;

  ELSE
    RAISE EXCEPTION 'Unknown action %', p_action USING ERRCODE = '22023';
  END IF;

  RETURN row_to_json(v_shift);
END;
$$;

REVOKE ALL ON FUNCTION wam_transition(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION wam_transition(TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
