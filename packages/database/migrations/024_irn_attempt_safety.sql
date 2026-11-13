-- Additive repair of 023. Legacy artifacts have no independently verified live provenance.
UPDATE finos.invoice_irns SET mode = 'SIMULATION', generated_by = 'SIMULATION';
ALTER TABLE finos.invoice_irns ALTER COLUMN mode SET DEFAULT 'SIMULATION';
ALTER TABLE finos.invoice_irns ADD CONSTRAINT invoice_irns_legacy_simulation CHECK (mode = 'SIMULATION' AND generated_by = 'SIMULATION');

ALTER TABLE finos.gst_irn_claims DROP CONSTRAINT gst_irn_claims_business_id_invoice_id_provider_name_environ_key;
ALTER TABLE finos.gst_irn_claims ADD COLUMN source_version bigint;
ALTER TABLE finos.gst_irn_claims ADD COLUMN document_identity jsonb;
ALTER TABLE finos.gst_irn_claims ADD COLUMN document_key text;
-- Keep old successes blocked pending independent reconciliation, never promote them.
UPDATE finos.gst_irn_claims SET status = 'UNKNOWN_OUTCOME' WHERE status = 'SUCCESS';
CREATE UNIQUE INDEX gst_irn_claims_active_invoice ON finos.gst_irn_claims (business_id, invoice_id, environment) WHERE status <> 'FAILED';
CREATE UNIQUE INDEX gst_irn_claims_active_document ON finos.gst_irn_claims (business_id, environment, document_key) WHERE status <> 'FAILED';

CREATE TABLE finos.irn_artifacts (
  business_id uuid NOT NULL REFERENCES finos.businesses(id),
  invoice_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('LIVE', 'SIMULATION')),
  provider_name text NOT NULL CHECK (provider_name IN ('NIC', 'GSP', 'SIMULATION')),
  claim_id uuid NOT NULL REFERENCES finos.gst_irn_claims(id),
  irn text NOT NULL CHECK (irn ~ '^[0-9a-fA-F]{64}$'),
  ack_no text NOT NULL CHECK (ack_no ~ '^[0-9]+$'),
  ack_dt timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CANCELLED')),
  verified_live boolean NOT NULL,
  signed_invoice text,
  signed_qr text,
  PRIMARY KEY (business_id, invoice_id, environment),
  FOREIGN KEY (business_id, invoice_id) REFERENCES finos.invoices(business_id,id),
  CHECK ((environment = 'LIVE' AND verified_live AND provider_name IN ('NIC','GSP')) OR
         (environment = 'SIMULATION' AND NOT verified_live AND provider_name = 'SIMULATION'))
);
ALTER TABLE finos.irn_artifacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finos.irn_artifacts
 USING (business_id = current_setting('finos.business_id',true)::uuid)
 WITH CHECK (business_id = current_setting('finos.business_id',true)::uuid);
GRANT SELECT, INSERT ON finos.irn_artifacts TO finos_app;
REVOKE UPDATE, DELETE ON finos.gst_operations FROM finos_app;
REVOKE DELETE ON finos.gst_irn_claims FROM finos_app;
