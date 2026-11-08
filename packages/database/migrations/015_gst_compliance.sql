-- 015_gst_compliance.sql - IRN/e-way Provider Configuration and Persistence
-- Adds provider configs, credentials, operations, e-way bills, and events
-- Compatible with migration 008_invoice_irns.sql and accounts for migration 012 revoking invoice_irns from finos_app

-- Enable UUID extension if not present
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Provider configuration table for IRN/e-way adapters
-- Non-secret metadata only; secrets in provider_credentials
CREATE TABLE IF NOT EXISTS finos.provider_configs (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES finos.businesses(id) ON DELETE CASCADE,
  provider_type text NOT NULL CHECK (provider_type IN ('IRN', 'E_WAY', 'BOTH')),
  provider_name text NOT NULL CHECK (provider_name IN ('NIC', 'GSP', 'SIMULATION')),
  host text, -- Required for GSP
  api_version text DEFAULT 'v1', -- Required for GSP
  client_id text, -- Required for GSP
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE', 'NOT_CONFIGURED')),
  config_metadata jsonb NOT NULL DEFAULT '{}', -- Non-secret configuration
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  
  UNIQUE (business_id, provider_type, provider_name)
);

-- Enable RLS on provider_configs
ALTER TABLE finos.provider_configs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.provider_configs;
CREATE POLICY tenant_isolation ON finos.provider_configs
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

-- Grant necessary permissions to finos_app (migration 012 revoked ALL on invoice_irns)
-- Provider configs need SELECT/INSERT/UPDATE for configuration management
GRANT SELECT, INSERT, UPDATE ON finos.provider_configs TO finos_app;

-- Provider credentials table (encrypted secrets)
-- Separate from config for security and key rotation
CREATE TABLE IF NOT EXISTS finos.provider_credentials (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES finos.businesses(id) ON DELETE CASCADE,
  provider_config_id uuid NOT NULL REFERENCES finos.provider_configs(id) ON DELETE CASCADE,
  encrypted_secret text NOT NULL, -- AES-256-GCM sealed credential (base64)
  key_version text NOT NULL, -- Key rotation identifier
  aad text NOT NULL, -- Additional Authenticated Data for seal
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  
  UNIQUE (provider_config_id)
);

-- Enable RLS on provider_credentials
ALTER TABLE finos.provider_credentials ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.provider_credentials;
CREATE POLICY tenant_isolation ON finos.provider_credentials
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

-- finos_app needs SELECT for reading credentials, INSERT/UPDATE for rotation
GRANT SELECT, INSERT, UPDATE ON finos.provider_credentials TO finos_app;

-- Extend invoice_irns table safely (migration 008 created it)
-- Add status column for idempotency and lifecycle tracking
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'invoice_irns' AND column_name = 'status'
  ) THEN
    ALTER TABLE finos.invoice_irns ADD COLUMN status text NOT NULL DEFAULT 'ACTIVE' 
      CHECK (status IN ('ACTIVE', 'CANCELLED', 'FAILED', 'PENDING'));
  END IF;
END $$;

-- Add ewb columns to existing invoice_irns table if missing
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'invoice_irns' AND column_name = 'ewb_no'
  ) THEN
    ALTER TABLE finos.invoice_irns ADD COLUMN ewb_no text;
    ALTER TABLE finos.invoice_irns ADD COLUMN ewb_dt timestamptz;
    ALTER TABLE finos.invoice_irns ADD COLUMN ewb_valid_till timestamptz;
  END IF;
END $$;

-- Idempotency constraint: one active IRN per business per invoice
-- Migration 008 has PRIMARY KEY (business_id, invoice_id) so this is for IRN uniqueness
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_irns_irn_unique_active 
  ON finos.invoice_irns (business_id, irn) 
  WHERE status = 'ACTIVE';

-- Grant necessary permissions on invoice_irns (migration 012 revoked ALL)
-- finos_app needs SELECT, INSERT, UPDATE for IRN lifecycle
GRANT SELECT, INSERT, UPDATE ON finos.invoice_irns TO finos_app;

-- GST Operations log table
-- Tracks all provider operations for audit and debugging
CREATE TABLE IF NOT EXISTS finos.gst_operations (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES finos.businesses(id) ON DELETE CASCADE,
  provider_config_id uuid REFERENCES finos.provider_configs(id) ON DELETE SET NULL,
  operation_type text NOT NULL CHECK (operation_type IN (
    'IRN_GENERATE', 'IRN_CANCEL', 'IRN_STATUS',
    'EWB_GENERATE', 'EWB_UPDATE_VEHICLE', 'EWB_EXTEND', 'EWB_CANCEL', 'EWB_STATUS'
  )),
  provider_name text NOT NULL CHECK (provider_name IN ('NIC', 'GSP', 'SIMULATION')),
  request_id text NOT NULL,
  request_payload jsonb NOT NULL,
  response_payload jsonb,
  status text NOT NULL CHECK (status IN ('SUCCESS', 'FAILED', 'UNKNOWN_OUTCOME')),
  error_message text,
  http_status integer,
  duration_ms integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Enable RLS on gst_operations
ALTER TABLE finos.gst_operations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.gst_operations;
CREATE POLICY tenant_isolation ON finos.gst_operations
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_gst_operations_business_created 
  ON finos.gst_operations (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gst_operations_request_id 
  ON finos.gst_operations (request_id);

GRANT SELECT, INSERT ON finos.gst_operations TO finos_app;

-- E-way bill tracking table
-- Separate from invoice_irns for full lifecycle management
CREATE TABLE IF NOT EXISTS finos.eway_bills (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES finos.businesses(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL,
  ewb_no text NOT NULL,
  ewb_dt timestamptz NOT NULL,
  valid_till timestamptz NOT NULL,
  vehicle_number text,
  transporter_id text,
  transporter_name text,
  irn text,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CANCELLED', 'EXPIRED', 'FAILED', 'EXTENDED')),
  generated_by text NOT NULL CHECK (generated_by IN ('SIMULATION', 'GSP', 'NIC')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  
  UNIQUE (business_id, ewb_no),
  UNIQUE (business_id, invoice_id)
);

-- Foreign key to invoice_irns (composite key from migration 008)
ALTER TABLE finos.eway_bills 
  ADD CONSTRAINT fk_eway_bills_invoice_irns 
  FOREIGN KEY (business_id, invoice_id) 
  REFERENCES finos.invoice_irns(business_id, invoice_id) 
  ON DELETE CASCADE;

-- Enable RLS on eway_bills
ALTER TABLE finos.eway_bills ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.eway_bills;
CREATE POLICY tenant_isolation ON finos.eway_bills
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_eway_bills_business_status 
  ON finos.eway_bills (business_id, status);
CREATE INDEX IF NOT EXISTS idx_eway_bills_valid_till 
  ON finos.eway_bills (valid_till) WHERE status IN ('ACTIVE', 'EXTENDED');

GRANT SELECT, INSERT, UPDATE ON finos.eway_bills TO finos_app;

-- Provider Events table
-- Event sourcing for GST operations (credential rotation, config changes, etc.)
CREATE TABLE IF NOT EXISTS finos.provider_events (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES finos.businesses(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN (
    'IRN_GENERATED', 'IRN_CANCELLED',
    'EWB_GENERATED', 'EWB_UPDATED', 'EWB_EXTENDED', 'EWB_CANCELLED',
    'CREDENTIAL_ROTATED', 'CONFIG_CHANGED', 'PROVIDER_SWITCHED'
  )),
  entity_id text NOT NULL, -- IRN, EWB number, config ID, or credential ID
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Enable RLS on provider_events
ALTER TABLE finos.provider_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.provider_events;
CREATE POLICY tenant_isolation ON finos.provider_events
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

-- Index for event sourcing queries
CREATE INDEX IF NOT EXISTS idx_provider_events_business_created 
  ON finos.provider_events (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_provider_events_entity 
  ON finos.provider_events (entity_id);

GRANT SELECT, INSERT ON finos.provider_events TO finos_app;

-- Backfill existing e-way data from invoice_irns if present
-- Uses current_setting for tenant isolation
INSERT INTO finos.eway_bills (business_id, invoice_id, ewb_no, ewb_dt, valid_till, status, generated_by)
SELECT business_id, invoice_id, ewb_no, ewb_dt, ewb_valid_till, 'ACTIVE', 'MIGRATION'
FROM finos.invoice_irns
WHERE ewb_no IS NOT NULL 
  AND business_id = current_setting('finos.business_id', true)::uuid
ON CONFLICT (business_id, ewb_no) DO NOTHING;