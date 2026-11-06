-- Phase 2: public API credentials. Browser sessions remain in finos.sessions;
-- integrations receive a revocable, hashed, business-scoped key.
CREATE TABLE IF NOT EXISTS finos.api_keys (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES finos.businesses(id),
  name        text NOT NULL,
  key_prefix  text NOT NULL,
  key_hash    text NOT NULL UNIQUE,
  active      boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES finos.users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

ALTER TABLE finos.api_keys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON finos.api_keys;
CREATE POLICY tenant_isolation ON finos.api_keys
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE ON finos.api_keys TO finos_migrator;
GRANT SELECT, INSERT, UPDATE ON finos.api_keys TO finos_app;
CREATE INDEX IF NOT EXISTS idx_api_keys_business_active ON finos.api_keys(business_id, active);
