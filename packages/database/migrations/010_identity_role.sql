DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'finos_identity') THEN
    CREATE ROLE finos_identity LOGIN BYPASSRLS;
  END IF;
END $$;
ALTER ROLE finos_identity PASSWORD NULL;
GRANT USAGE ON SCHEMA finos TO finos_identity;
GRANT SELECT ON finos.users, finos.businesses, finos.memberships, finos.sessions,
  finos.api_keys, finos.app_settings, finos.invoice_irns TO finos_identity;
GRANT INSERT ON finos.sessions, finos.app_settings, finos.invoice_irns TO finos_identity;
GRANT UPDATE ON finos.sessions, finos.api_keys, finos.app_settings,
  finos.invoice_irns, finos.businesses TO finos_identity;
