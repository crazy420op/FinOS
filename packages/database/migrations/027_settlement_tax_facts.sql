-- 027_settlement_tax_facts.sql
-- Provider settlement fee tax is a recorded Input GST debit (R20). It is not a
-- catalogue-taxed purchase: there is no tax rule, no supplier GSTIN and no
-- taxable base to attribute to a rate. Record it as an append-only source fact
-- so the GST workpaper includes it in register totals and ledger reconciliation
-- while the GST service flags it unresolved instead of inventing a rate bucket.
--
-- Forward-only and additive: existing rows are untouched and no posted journal
-- is rewritten.

ALTER TABLE finos.document_tax_facts
  DROP CONSTRAINT IF EXISTS document_tax_facts_document_type_check;

ALTER TABLE finos.document_tax_facts
  ADD CONSTRAINT document_tax_facts_document_type_check
  CHECK (document_type IN ('INVOICE', 'CREDIT_NOTE', 'BILL', 'PURCHASE_RETURN', 'SETTLEMENT'));

-- A settlement fee tax fact has no effective tax-rule version. Nullable rule_id
-- is still covered by the composite foreign key whenever it is present.
ALTER TABLE finos.document_tax_facts
  ALTER COLUMN rule_id DROP NOT NULL;
