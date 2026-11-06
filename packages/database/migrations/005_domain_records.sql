-- Phase 5-8 persistence seam for domain aggregates whose normalized tables are
-- still being introduced. Records are tenant-scoped, versioned by operation
-- and key, and encoded with explicit bigint/Decimal/Money tags.
CREATE TABLE IF NOT EXISTS finos.domain_records (
  business_id uuid NOT NULL REFERENCES finos.businesses(id),
  op          text NOT NULL,
  record_key  text NOT NULL,
  payload     jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, op, record_key)
);
ALTER TABLE finos.domain_records ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON finos.domain_records;
CREATE POLICY tenant_isolation ON finos.domain_records
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON finos.domain_records TO finos_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON finos.domain_records TO finos_app;
