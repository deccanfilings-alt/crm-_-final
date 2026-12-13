-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 106 (compliance calendar). Not an undo file.

-- 106: compliance calendar (docs/work-assignment.md, "Compliance calendar").
-- Statutory due dates (GSTR-1, GSTR-3B, TDS, ITR, PT, PF ...) as rules,
-- which filings each client has, and government extensions. The CRM makes
-- one task per client, per filing, per period ("GSTR-3B · Nov 2026"), with
-- our target date and the legal due date.
--
--   compliance_types         the rules (one set per account, editable)
--   compliance_due_overrides a period's legal date moved (govt extension)
--   client_compliances       which filings a client has, and who does them
--   action_items.*           compliance_type_id, compliance_period,
--                            legal_due_date on the tasks it makes
--
-- Additive: new tables and nullable columns only. Everyone in the account
-- can read; Team Leaders and owners can change. The task maker runs with
-- the service role.
-- Undo: supabase/undo/106_compliance_calendar.undo.sql

CREATE TABLE IF NOT EXISTS compliance_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code TEXT NOT NULL CHECK (code ~ '^[A-Z0-9_]{2,40}$'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  team TEXT CHECK (team IS NULL OR length(team) <= 60),
  -- {"kind":"monthly","day":11,"months_after":1,...} etc. (src/lib/compliance/schedule.ts)
  rule JSONB NOT NULL,
  target_days_before INTEGER NOT NULL DEFAULT 3 CHECK (target_days_before BETWEEN 0 AND 60),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, code)
);

CREATE TABLE IF NOT EXISTS compliance_due_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  compliance_type_id UUID NOT NULL REFERENCES compliance_types(id) ON DELETE CASCADE,
  period_key TEXT NOT NULL CHECK (length(period_key) <= 40),
  due_date DATE NOT NULL,
  note TEXT CHECK (note IS NULL OR length(note) <= 200),
  created_by UUID REFERENCES profiles(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (compliance_type_id, period_key)
);

CREATE TABLE IF NOT EXISTS client_compliances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  compliance_type_id UUID NOT NULL REFERENCES compliance_types(id) ON DELETE CASCADE,
  -- Empty: the client's Handled by person, else whoever added it.
  assignee_id UUID REFERENCES profiles(user_id) ON DELETE SET NULL,
  -- Tasks are made only for legal due dates on or after this day.
  starts_on DATE NOT NULL DEFAULT CURRENT_DATE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  created_by UUID REFERENCES profiles(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contact_id, compliance_type_id)
);
CREATE INDEX IF NOT EXISTS idx_client_compliances_account ON client_compliances(account_id, compliance_type_id);

ALTER TABLE action_items
  ADD COLUMN IF NOT EXISTS compliance_type_id UUID REFERENCES compliance_types(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS compliance_period TEXT,
  ADD COLUMN IF NOT EXISTS legal_due_date DATE;

-- One task per client, filing and period: running the task maker twice is harmless.
CREATE UNIQUE INDEX IF NOT EXISTS action_items_compliance_once
  ON action_items(contact_id, compliance_type_id, compliance_period)
  WHERE compliance_type_id IS NOT NULL;

-- Row level security: read for the account, write for Team Leaders and owners.
ALTER TABLE compliance_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance_due_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_compliances ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS compliance_types_read ON compliance_types;
CREATE POLICY compliance_types_read ON compliance_types FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS compliance_types_write ON compliance_types;
CREATE POLICY compliance_types_write ON compliance_types FOR ALL
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS compliance_due_overrides_read ON compliance_due_overrides;
CREATE POLICY compliance_due_overrides_read ON compliance_due_overrides FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS compliance_due_overrides_write ON compliance_due_overrides;
CREATE POLICY compliance_due_overrides_write ON compliance_due_overrides FOR ALL
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS client_compliances_read ON client_compliances;
CREATE POLICY client_compliances_read ON client_compliances FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS client_compliances_write ON client_compliances;
CREATE POLICY client_compliances_write ON client_compliances FOR ALL
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));

NOTIFY pgrst, 'reload schema';

-- Check (expect: 3 | 6 | 3 | 1 | <number of tasks>)
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'
     AND table_name IN ('compliance_types', 'compliance_due_overrides', 'client_compliances'))::int AS new_tables,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
     AND tablename IN ('compliance_types', 'compliance_due_overrides', 'client_compliances'))::int AS policies,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'action_items'
     AND column_name IN ('compliance_type_id', 'compliance_period', 'legal_due_date'))::int AS task_columns,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'action_items_compliance_once')::int AS once_index,
  (SELECT count(*) FROM action_items)::int AS tasks;
