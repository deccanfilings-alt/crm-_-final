-- 088: Invoices and their line items: only Team Member (agent) and up
-- can create, change or delete them. Reading stays open to every member.
--
-- Migration 065 let any member of the account (viewers included) insert,
-- update and delete invoices and invoice_items directly through the API,
-- so a read-only viewer could record a payment. The API routes already
-- check the role; this makes the database enforce it too. Same rule as
-- invoice_ledger_lines (077) and billing_save_invoice.
--
-- Only policies change; no data is touched. Safe to re-run.
-- Undo: supabase/undo/088_invoice_writes_agent_only.undo.sql (puts back 065's policies).

BEGIN;

-- invoices ----------------------------------------------------
DROP POLICY IF EXISTS "Users can insert invoices in their account" ON public.invoices;
CREATE POLICY "Users can insert invoices in their account"
  ON public.invoices FOR INSERT
  WITH CHECK (
    account_id = (SELECT account_id FROM public.profiles WHERE user_id = auth.uid())
    AND is_account_member(account_id, 'agent')
  );

DROP POLICY IF EXISTS "Users can update invoices in their account" ON public.invoices;
CREATE POLICY "Users can update invoices in their account"
  ON public.invoices FOR UPDATE
  USING (
    account_id = (SELECT account_id FROM public.profiles WHERE user_id = auth.uid())
    AND is_account_member(account_id, 'agent')
  )
  WITH CHECK (
    account_id = (SELECT account_id FROM public.profiles WHERE user_id = auth.uid())
    AND is_account_member(account_id, 'agent')
  );

DROP POLICY IF EXISTS "Users can delete draft invoices in their account" ON public.invoices;
CREATE POLICY "Users can delete draft invoices in their account"
  ON public.invoices FOR DELETE
  USING (
    account_id = (SELECT account_id FROM public.profiles WHERE user_id = auth.uid())
    AND is_account_member(account_id, 'agent')
    AND status = 'draft'
  );

-- invoice_items: members read, agents write -------------------
DROP POLICY IF EXISTS "Users can manage invoice_items" ON public.invoice_items;

DROP POLICY IF EXISTS invoice_items_select ON public.invoice_items;
CREATE POLICY invoice_items_select ON public.invoice_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = invoice_id AND is_account_member(i.account_id)));

DROP POLICY IF EXISTS invoice_items_write ON public.invoice_items;
CREATE POLICY invoice_items_write ON public.invoice_items FOR ALL
  USING (EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = invoice_id AND is_account_member(i.account_id, 'agent')))
  WITH CHECK (EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = invoice_id AND is_account_member(i.account_id, 'agent')));

COMMIT;

NOTIFY pgrst, 'reload schema';
