-- UNDO for 107_compliance_filed.sql. Drops the three board columns (their values are lost; tasks stay).
ALTER TABLE action_items DROP CONSTRAINT IF EXISTS action_items_arn_length;
ALTER TABLE action_items
  DROP COLUMN IF EXISTS docs_received_on,
  DROP COLUMN IF EXISTS filed_on,
  DROP COLUMN IF EXISTS arn;
NOTIFY pgrst, 'reload schema';
