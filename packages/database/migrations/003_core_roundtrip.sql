-- =============================================================================
-- finOS — 003_core_roundtrip.sql
-- Closes schema gaps between 001_init.sql and the domain records so the core
-- sales/collections slice round-trips faithfully. Applied on first init after
-- 001 and 002.
-- =============================================================================

-- Sales: invoices need createdAt and their posted journal ids.
ALTER TABLE finos.invoices ADD COLUMN IF NOT EXISTS created_at timestamptz;
ALTER TABLE finos.invoices ADD COLUMN IF NOT EXISTS journal_ids jsonb NOT NULL DEFAULT '[]';

-- Sales: invoice lines need the resolved tax category and the per-component tax
-- breakdown (taxLines) so GST registers can be rebuilt without re-deriving.
ALTER TABLE finos.invoice_lines ADD COLUMN IF NOT EXISTS tax_category_id text;
ALTER TABLE finos.invoice_lines ADD COLUMN IF NOT EXISTS tax_lines jsonb NOT NULL DEFAULT '[]';

-- Tax facts: keep document date and counterparty identity for GSTR-1/GSTR-3B.
ALTER TABLE finos.document_tax_lines ADD COLUMN IF NOT EXISTS document_date date;
ALTER TABLE finos.document_tax_lines ADD COLUMN IF NOT EXISTS party_id uuid;
ALTER TABLE finos.document_tax_lines ADD COLUMN IF NOT EXISTS party_gstin text;

-- Document metadata: free text shown on the printed invoice (plan §1.1 gap 1).
ALTER TABLE finos.invoices ADD COLUMN IF NOT EXISTS notes text;

-- Banking: link a bank account to its ledger account code.
ALTER TABLE finos.bank_accounts ADD COLUMN IF NOT EXISTS ledger_account_code text;
