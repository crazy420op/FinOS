-- Migration 018: Durable Outbox Delivery Table and Grants
-- Provides business-scoped, fenced, durable outbox delivery tracking.

CREATE TABLE IF NOT EXISTS finos.outbox_delivery (
  business_id     uuid NOT NULL,
  id              text NOT NULL,
  status          text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RUNNING', 'DONE', 'DEAD')),
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts    integer NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  lease_until     timestamptz,
  claim_token     text,
  available_at    timestamptz NOT NULL DEFAULT now(),
  last_error_code text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id),
  CONSTRAINT fk_outbox_delivery_outbox FOREIGN KEY (business_id, id)
    REFERENCES finos.outbox(business_id, id) ON DELETE CASCADE
);

-- Index for claim queries: find claimable records ordered by sequence
CREATE INDEX IF NOT EXISTS idx_outbox_delivery_claimable
  ON finos.outbox_delivery(business_id, status, available_at);

CREATE INDEX IF NOT EXISTS idx_outbox_delivery_lease
  ON finos.outbox_delivery(business_id, status, lease_until);

-- Row Level Security
ALTER TABLE finos.outbox_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE finos.outbox_delivery FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.outbox_delivery;
CREATE POLICY tenant_isolation ON finos.outbox_delivery
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

-- Grants: finos_app can SELECT, INSERT, UPDATE, but NEVER DELETE.
-- Outbox table append-only grants remain unchanged.
GRANT SELECT, INSERT, UPDATE ON finos.outbox_delivery TO finos_app;
REVOKE DELETE ON finos.outbox_delivery FROM finos_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON finos.outbox_delivery TO finos_migrator;
