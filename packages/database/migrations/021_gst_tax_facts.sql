-- 021_gst_tax_facts.sql
-- Append-only GST source facts.
--
-- finos.document_tax_lines merged source lines by (document, HSN, component) and
-- kept only the first rate, so a per-rate taxable base cannot be reconstructed
-- from it. Each row here is one immutable source fact with its own UUID and the
-- exact tax lines that produced it. GST buckets are attributed from these facts
-- before any display consolidation, so a document+HSN row that mixes rates
-- credits each rate bucket with only its own base.
--
-- Legacy document_tax_lines rows are intentionally not backfilled: they do not
-- carry enough evidence to prove an exact per-rate split. Hydration keeps them
-- as unresolved evidence in totals and never invents a bucket for them.

CREATE TABLE IF NOT EXISTS finos.document_tax_facts (
  business_id     uuid NOT NULL REFERENCES finos.businesses(id),
  id              uuid NOT NULL,
  document_type   text NOT NULL CHECK (document_type IN ('INVOICE', 'CREDIT_NOTE', 'BILL', 'PURCHASE_RETURN')),
  document_id     text NOT NULL,
  document_date   date NOT NULL,
  rule_id         uuid NOT NULL,
  supply_type     text NOT NULL CHECK (supply_type IN ('INTRASTATE', 'INTERSTATE')),
  place_of_supply text NOT NULL,
  party_id        uuid,
  party_gstin     text,
  hsn             text NOT NULL,
  taxable_paise   bigint NOT NULL,
  -- Exact serialized TaxLine[] ({component, rate, amount}) for this source fact.
  tax_lines       jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id),
  CONSTRAINT fk_document_tax_facts_rule
    FOREIGN KEY (business_id, rule_id) REFERENCES finos.tax_rule_versions(business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_document_tax_facts_document
  ON finos.document_tax_facts (business_id, document_type, document_id);
CREATE INDEX IF NOT EXISTS idx_document_tax_facts_date
  ON finos.document_tax_facts (business_id, document_date);

-- Row Level Security: tenant-scoped like every other financial table.
ALTER TABLE finos.document_tax_facts ENABLE ROW LEVEL SECURITY;
ALTER TABLE finos.document_tax_facts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.document_tax_facts;
CREATE POLICY tenant_isolation ON finos.document_tax_facts
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

-- Append-only for the runtime role: it may read and append, never rewrite or
-- delete a source fact.
GRANT SELECT, INSERT ON finos.document_tax_facts TO finos_app;
REVOKE UPDATE, DELETE ON finos.document_tax_facts FROM finos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON finos.document_tax_facts TO finos_migrator;
