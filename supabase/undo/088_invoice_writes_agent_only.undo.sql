-- Undo 088: puts back migration 065's invoice policies (any member,
-- viewers included, can write invoices and invoice_items). No data changes.
BEGIN;

DROP POLICY IF EXISTS "Users can insert invoices in their account" ON public.invoices;
CREATE POLICY "Users can insert invoices in their account"
  ON public.invoices FOR INSERT
  WITH CHECK (account_id = (SELECT account_id FROM public.profiles WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "Users can update invoices in their account" ON public.invoices;
CREATE POLICY "Users can update invoices in their account"
  ON public.invoices FOR UPDATE
  USING (account_id = (SELECT account_id FROM public.profiles WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "Users can delete draft invoices in their account" ON public.invoices;
CREATE POLICY "Users can delete draft invoices in their account"
  ON public.invoices FOR DELETE
  USING (
    account_id = (SELECT account_id FROM public.profiles WHERE user_id = auth.uid())
    AND status = 'draft'
  );

DROP POLICY IF EXISTS invoice_items_select ON public.invoice_items;
DROP POLICY IF EXISTS invoice_items_write ON public.invoice_items;
DROP POLICY IF EXISTS "Users can manage invoice_items" ON public.invoice_items;
CREATE POLICY "Users can manage invoice_items"
  ON public.invoice_items FOR ALL
  USING (
    invoice_id IN (
      SELECT id FROM public.invoices WHERE account_id = (
        SELECT account_id FROM public.profiles WHERE user_id = auth.uid()
      )
    )
  );

COMMIT;

NOTIFY pgrst, 'reload schema';
