-- 081: INR as the default currency.
--
-- Deccan Filings works in rupees, but accounts (migration 021) and
-- deals (migration 001) still defaulted to USD. Quotations, invoices
-- and quotation settings already default to INR (057, 065); they are
-- restated here so every money table reads the same.
--
-- Data changes (kept deliberately small):
--   - accounts still on the old 'USD' default move to 'INR', so new
--     deals in the CRM default to rupees;
--   - quotation settings still on 'USD' move to 'INR'.
-- Existing deals, quotations and invoices keep the currency they were
-- saved with; nothing is converted.
--
-- Safe to re-run.

-- New rows
ALTER TABLE public.accounts           ALTER COLUMN default_currency SET DEFAULT 'INR';
ALTER TABLE public.deals              ALTER COLUMN currency         SET DEFAULT 'INR';
ALTER TABLE public.quotations         ALTER COLUMN currency         SET DEFAULT 'INR';
ALTER TABLE public.invoices           ALTER COLUMN currency         SET DEFAULT 'INR';
ALTER TABLE public.quotation_settings ALTER COLUMN default_currency SET DEFAULT 'INR';

-- The account (and its quotation settings) still on USD
UPDATE public.accounts
SET default_currency = 'INR'
WHERE default_currency = 'USD';

UPDATE public.quotation_settings
SET default_currency = 'INR'
WHERE default_currency = 'USD';
