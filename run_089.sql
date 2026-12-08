-- 089: Payment receipts (Billing -> Receipts).
--
-- A receipt acknowledges money received against one or more invoices
-- (format: RECEIVED FROM, RECEIPT DETAILS, RECEIPT FOR table). It is made
-- on request ("Make receipt") after a payment is recorded on the invoice.
--
--   receipts       one row per receipt, numbered DF-RC-1001, DF-RC-1002, ...
--                  (own series in quotation_settings), with a snapshot of
--                  who it's from and who issued it, so it never changes later.
--   receipt_lines  the invoices it covers: number, date, invoice amount,
--                  this receipt's amount, and what was still due after it.
--
-- All writes go through two functions (Team Member and up):
--   billing_create_receipt(invoice_ids[], amounts[], date, mode, remark)
--     locks the invoices, refuses more than has been paid on an invoice
--     and not already receipted, allocates the number, writes the rows.
--   billing_cancel_receipt(id, reason)
--     receipts are cancelled, never deleted (the series has no gaps).
-- Signed-in members can read their account's receipts; nobody writes the
-- tables directly.
--
-- Additive: new columns with defaults, two new tables, two new functions.
-- Undo: supabase/undo/089_receipts.undo.sql

BEGIN;

ALTER TABLE quotation_settings
  ADD COLUMN IF NOT EXISTS receipt_prefix TEXT NOT NULL DEFAULT 'DF-RC-',
  ADD COLUMN IF NOT EXISTS next_receipt_number INT NOT NULL DEFAULT 1001;

CREATE TABLE IF NOT EXISTS receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  receipt_number TEXT NOT NULL,
  receipt_date DATE NOT NULL,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  received_from JSONB NOT NULL DEFAULT '{}'::jsonb,
  issued_by JSONB NOT NULL DEFAULT '{}'::jsonb,
  payment_mode TEXT NOT NULL,
  remark TEXT,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'cancelled')),
  cancel_reason TEXT,
  cancelled_at TIMESTAMPTZ,
  created_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT receipts_number_unique UNIQUE (account_id, receipt_number)
);
CREATE INDEX IF NOT EXISTS receipts_account_date_idx ON receipts (account_id, receipt_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS receipt_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id UUID NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL,
  invoice_number TEXT NOT NULL,
  invoice_date DATE,
  invoice_amount NUMERIC(14, 2) NOT NULL,
  receipt_amount NUMERIC(14, 2) NOT NULL CHECK (receipt_amount > 0),
  due_amount NUMERIC(14, 2) NOT NULL,
  position INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS receipt_lines_receipt_idx ON receipt_lines (receipt_id);
CREATE INDEX IF NOT EXISTS receipt_lines_invoice_idx ON receipt_lines (invoice_id);

ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipt_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS receipts_select ON receipts;
CREATE POLICY receipts_select ON receipts FOR SELECT USING (is_account_member(account_id));

DROP POLICY IF EXISTS receipt_lines_select ON receipt_lines;
CREATE POLICY receipt_lines_select ON receipt_lines FOR SELECT
  USING (EXISTS (SELECT 1 FROM receipts r WHERE r.id = receipt_id AND is_account_member(r.account_id)));

REVOKE ALL ON receipts, receipt_lines FROM anon;
REVOKE INSERT, UPDATE, DELETE ON receipts, receipt_lines FROM authenticated;
GRANT SELECT ON receipts, receipt_lines TO authenticated;
GRANT ALL ON receipts, receipt_lines TO service_role;

-- ---------------------------------------------------------------
-- Create a receipt
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION billing_create_receipt(
  p_invoice_ids UUID[],
  p_amounts NUMERIC[],
  p_date DATE,
  p_mode TEXT,
  p_remark TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_n INT := COALESCE(array_length(p_invoice_ids, 1), 0);
  v_inv invoices%ROWTYPE;
  v_first invoices%ROWTYPE;
  v_amount NUMERIC(14, 2);
  v_done NUMERIC(14, 2);
  v_total NUMERIC(14, 2) := 0;
  v_prefix TEXT;
  v_counter INT;
  v_max INT;
  v_num INT;
  v_id UUID;
  i INT;
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account, 'agent') THEN
    RAISE EXCEPTION 'You don''t have permission to make receipts' USING ERRCODE = '42501';
  END IF;
  IF v_n < 1 OR v_n > 20 OR v_n <> COALESCE(array_length(p_amounts, 1), 0) THEN
    RAISE EXCEPTION 'Pick between 1 and 20 invoices, each with an amount' USING ERRCODE = '22023';
  END IF;
  IF (SELECT COUNT(DISTINCT x) FROM unnest(p_invoice_ids) x) <> v_n THEN
    RAISE EXCEPTION 'The same invoice is listed twice' USING ERRCODE = '22023';
  END IF;
  IF p_date IS NULL OR p_date > (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 1 THEN
    RAISE EXCEPTION 'Enter the date the money was received (not in the future)' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(TRIM(p_mode), '') = '' THEN
    RAISE EXCEPTION 'Choose the payment mode' USING ERRCODE = '22023';
  END IF;

  -- Check every invoice (locked, so two receipts at once can't both pass).
  FOR i IN 1..v_n LOOP
    SELECT * INTO v_inv FROM invoices
     WHERE id = p_invoice_ids[i] AND account_id = v_account AND deleted_at IS NULL
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Invoice not found' USING ERRCODE = 'P0002';
    END IF;
    IF i = 1 THEN
      v_first := v_inv;
    ELSIF v_inv.contact_id IS DISTINCT FROM v_first.contact_id THEN
      RAISE EXCEPTION 'All invoices on one receipt must be for the same client' USING ERRCODE = '22023';
    END IF;
    IF v_inv.status IN ('cancelled', 'draft') THEN
      RAISE EXCEPTION '% is %; it can''t have a receipt', v_inv.invoice_number, v_inv.status USING ERRCODE = '22023';
    END IF;
    -- An old proforma's payment is copied onto its tax invoice: receipt that
    -- one, so the same money is never receipted twice.
    IF v_inv.invoice_type IS DISTINCT FROM 'tax_invoice' THEN
      RAISE EXCEPTION '% is a proforma; make the receipt from its tax invoice', v_inv.invoice_number USING ERRCODE = '22023';
    END IF;
    v_amount := ROUND(p_amounts[i], 2);
    IF v_amount IS NULL OR v_amount <= 0 THEN
      RAISE EXCEPTION 'Enter the amount for %', v_inv.invoice_number USING ERRCODE = '22023';
    END IF;
    SELECT COALESCE(SUM(l.receipt_amount), 0) INTO v_done
      FROM receipt_lines l JOIN receipts r ON r.id = l.receipt_id
     WHERE l.invoice_id = v_inv.id AND r.status = 'issued';
    IF v_amount > COALESCE(v_inv.paid_amount, 0) - v_done + 0.005 THEN
      RAISE EXCEPTION '% has % paid and % already on receipts; record the payment first',
        v_inv.invoice_number, COALESCE(v_inv.paid_amount, 0), v_done USING ERRCODE = '22023';
    END IF;
    v_total := v_total + v_amount;
  END LOOP;

  -- Number: own series, serialized on the account's settings row.
  INSERT INTO quotation_settings (account_id) VALUES (v_account) ON CONFLICT (account_id) DO NOTHING;
  SELECT receipt_prefix, next_receipt_number INTO v_prefix, v_counter
    FROM quotation_settings WHERE account_id = v_account FOR UPDATE;
  v_prefix := COALESCE(NULLIF(TRIM(v_prefix), ''), 'DF-RC-');
  SELECT MAX(SUBSTR(receipt_number, LENGTH(v_prefix) + 1)::INT) INTO v_max
    FROM receipts
   WHERE account_id = v_account
     AND LEFT(receipt_number, LENGTH(v_prefix)) = v_prefix
     AND SUBSTR(receipt_number, LENGTH(v_prefix) + 1) ~ '^[0-9]{1,9}$';
  v_num := GREATEST(COALESCE(v_counter, 1001), COALESCE(v_max, 0) + 1, 1);
  UPDATE quotation_settings SET next_receipt_number = v_num + 1, updated_at = NOW() WHERE account_id = v_account;

  INSERT INTO receipts (account_id, receipt_number, receipt_date, contact_id, received_from, issued_by,
                        payment_mode, remark, amount, created_by_user_id)
  VALUES (
    v_account,
    v_prefix || LPAD(v_num::TEXT, 4, '0'),
    p_date,
    v_first.contact_id,
    jsonb_strip_nulls(jsonb_build_object(
      'name', COALESCE(NULLIF(v_first.client_company, ''), v_first.client_name),
      'address', v_first.client_address, 'phone', v_first.client_phone,
      'email', v_first.client_email, 'gstin', v_first.client_gstin))
      || COALESCE(jsonb_strip_nulls(v_first.billed_to), '{}'::jsonb),
    jsonb_strip_nulls(jsonb_build_object(
      'name', v_first.company_name, 'address', v_first.company_address, 'phone', v_first.company_phone,
      'email', v_first.company_email, 'gstin', v_first.gstin, 'pan', v_first.pan,
      'logo_url', v_first.company_logo_url))
      || COALESCE(jsonb_strip_nulls(v_first.billed_from), '{}'::jsonb),
    LEFT(TRIM(p_mode), 40),
    NULLIF(LEFT(TRIM(COALESCE(p_remark, '')), 200), ''),
    v_total,
    auth.uid()
  )
  RETURNING id INTO v_id;

  FOR i IN 1..v_n LOOP
    SELECT * INTO v_inv FROM invoices WHERE id = p_invoice_ids[i];
    SELECT COALESCE(SUM(l.receipt_amount), 0) INTO v_done
      FROM receipt_lines l JOIN receipts r ON r.id = l.receipt_id
     WHERE l.invoice_id = v_inv.id AND r.status = 'issued';
    INSERT INTO receipt_lines (receipt_id, invoice_id, invoice_number, invoice_date, invoice_amount,
                               receipt_amount, due_amount, position)
    VALUES (v_id, v_inv.id, v_inv.invoice_number, v_inv.issue_date, v_inv.total_amount,
            ROUND(p_amounts[i], 2),
            GREATEST(0, v_inv.total_amount - v_done - ROUND(p_amounts[i], 2)),
            i);
  END LOOP;

  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION billing_create_receipt(UUID[], NUMERIC[], DATE, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION billing_create_receipt(UUID[], NUMERIC[], DATE, TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------
-- Cancel a receipt (kept, marked cancelled; its amounts free up again)
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION billing_cancel_receipt(p_id UUID, p_reason TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account, 'agent') THEN
    RAISE EXCEPTION 'You don''t have permission to cancel receipts' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(TRIM(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Give a reason for cancelling' USING ERRCODE = '22023';
  END IF;
  UPDATE receipts
     SET status = 'cancelled', cancel_reason = LEFT(TRIM(p_reason), 300), cancelled_at = NOW(), updated_at = NOW()
   WHERE id = p_id AND account_id = v_account AND status = 'issued';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Receipt not found or already cancelled' USING ERRCODE = 'P0002';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION billing_cancel_receipt(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION billing_cancel_receipt(UUID, TEXT) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- ---- Check (shows in the Results tab) ----
SELECT
  (SELECT count(*) FROM pg_policies WHERE tablename IN ('receipts', 'receipt_lines')) AS receipt_policies,
  (SELECT count(*) FROM pg_proc WHERE proname IN ('billing_create_receipt', 'billing_cancel_receipt')) AS receipt_functions,
  (SELECT count(*) FROM receipts) AS receipts_now,
  (SELECT count(*) FROM invoices) AS invoices_unchanged;
