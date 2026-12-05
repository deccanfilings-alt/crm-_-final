-- Undo 089: removes receipts. DELETES every receipt made since 089
-- (export them first if any were issued). Invoices are not touched.
BEGIN;

DROP FUNCTION IF EXISTS billing_cancel_receipt(UUID, TEXT);
DROP FUNCTION IF EXISTS billing_create_receipt(UUID[], NUMERIC[], DATE, TEXT, TEXT);
DROP TABLE IF EXISTS receipt_lines;
DROP TABLE IF EXISTS receipts;
ALTER TABLE quotation_settings
  DROP COLUMN IF EXISTS next_receipt_number,
  DROP COLUMN IF EXISTS receipt_prefix;

COMMIT;

NOTIFY pgrst, 'reload schema';
