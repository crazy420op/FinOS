-- =============================================================================
-- finOS — 002_app.sql
-- App-layer additions on top of 001_init.sql:
--   * auth fields on users (password_hash, active)
--   * business profile fields (name, address, state, place_of_supply, upi_id,
--     invoice_prefix)
--   * finos.business_state: optimistic-concurrency version per business
--   * grants + row-level security for the new tenant table
-- =============================================================================

-- Dev credentials for the two runtime roles created by 001_init.sql.
-- Production deployments should instead provision these from a secret store.
ALTER ROLE finos_app WITH LOGIN PASSWORD 'finos_app';
ALTER ROLE finos_migrator WITH LOGIN PASSWORD 'finos_migrator';

-- ---------------------------------------------------------------------------
-- Auth: users
-- ---------------------------------------------------------------------------
ALTER TABLE finos.users ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE finos.users ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

-- ---------------------------------------------------------------------------
-- Business profile (app settings, not accounting data)
-- ---------------------------------------------------------------------------
ALTER TABLE finos.businesses ADD COLUMN IF NOT EXISTS name text;
ALTER TABLE finos.businesses ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE finos.businesses ADD COLUMN IF NOT EXISTS state text;
ALTER TABLE finos.businesses ADD COLUMN IF NOT EXISTS place_of_supply text;
ALTER TABLE finos.businesses ADD COLUMN IF NOT EXISTS upi_id text;
ALTER TABLE finos.businesses ADD COLUMN IF NOT EXISTS invoice_prefix text;

-- ---------------------------------------------------------------------------
-- business_state: one row per business holding the monotonic write version.
-- Mutations send the version they loaded; a mismatch returns 409 and the client
-- refetches. This is the single-writer-per-business concurrency control.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS finos.business_state (
  business_id uuid PRIMARY KEY REFERENCES finos.businesses(id),
  version     bigint NOT NULL DEFAULT 0,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Row-level security for business_state (tenant-scoped, like other finos tables)
-- ---------------------------------------------------------------------------
ALTER TABLE finos.business_state ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON finos.business_state;
CREATE POLICY tenant_isolation ON finos.business_state
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON finos.business_state TO finos_migrator;
GRANT SELECT, INSERT, UPDATE ON finos.business_state TO finos_app;
