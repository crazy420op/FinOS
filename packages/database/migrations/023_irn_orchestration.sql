-- 023_irn_orchestration.sql
-- Durable pre-claims and orchestration safety for GST e-invoicing (IRN).
-- Enforces cross-process idempotency, crash-safety, and simulation segregation.

-- Durable pre-claims table scoped to tenant, document identity, provider, and environment.
-- The pre-claim is committed before external provider dispatch and updated atomically.
CREATE TABLE IF NOT EXISTS finos.gst_irn_claims (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES finos.businesses(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL,
  provider_name text NOT NULL CHECK (provider_name IN ('NIC', 'GSP', 'SIMULATION')),
  environment text NOT NULL CHECK (environment IN ('LIVE', 'SIMULATION')),
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED', 'UNKNOWN_OUTCOME')),
  irn text,
  ack_no text,
  ack_dt timestamptz,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- One active claim per document identity in a given environment
  UNIQUE (business_id, invoice_id, provider_name, environment)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gst_irn_claims_idempotency_key
  ON finos.gst_irn_claims (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_gst_irn_claims_invoice
  ON finos.gst_irn_claims (business_id, invoice_id, status);

ALTER TABLE finos.gst_irn_claims ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.gst_irn_claims;
CREATE POLICY tenant_isolation ON finos.gst_irn_claims
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON finos.gst_irn_claims TO finos_app;

-- Extend invoice_irns table safely for environment/mode segregation
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'invoice_irns' AND column_name = 'mode'
  ) THEN
    ALTER TABLE finos.invoice_irns ADD COLUMN mode text NOT NULL DEFAULT 'LIVE'
      CHECK (mode IN ('LIVE', 'SIMULATION'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'invoice_irns' AND column_name = 'generated_by'
  ) THEN
    ALTER TABLE finos.invoice_irns ADD COLUMN generated_by text NOT NULL DEFAULT 'SIMULATION'
      CHECK (generated_by IN ('SIMULATION', 'GSP', 'NIC'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_invoice_irns_active_mode
  ON finos.invoice_irns (business_id, invoice_id, mode)
  WHERE status = 'ACTIVE';

-- Index for UNKNOWN_OUTCOME lookups in gst_operations
CREATE INDEX IF NOT EXISTS idx_gst_operations_unknown_outcome
  ON finos.gst_operations (business_id, operation_type, status, ((request_payload->>'invoiceId')::text));

-- Permissions
GRANT SELECT, INSERT, UPDATE ON finos.invoice_irns TO finos_app;
GRANT SELECT, INSERT, UPDATE ON finos.gst_operations TO finos_app;
GRANT SELECT, INSERT ON finos.provider_events TO finos_app;
