CREATE TABLE IF NOT EXISTS finos.app_settings (
  business_id uuid PRIMARY KEY REFERENCES finos.businesses(id),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE finos.app_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON finos.app_settings;
CREATE POLICY tenant_isolation ON finos.app_settings
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON finos.app_settings TO finos_app;
