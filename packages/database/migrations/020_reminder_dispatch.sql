-- Migration 020: Reminder Dispatch Table and Grants
-- Provides durable ledger tracking for reminder dispatches to prevent duplicate sends across worker attempts.

CREATE TABLE IF NOT EXISTS finos.reminder_dispatches (
  business_id      uuid NOT NULL,
  job_id           text NOT NULL,
  channel          text NOT NULL CHECK (channel IN ('WHATSAPP', 'SMS')),
  provider         text NOT NULL CHECK (provider IN ('WHATSAPP_CLOUD', 'MSG91')),
  recipient_phone  text NOT NULL,
  attempt_token    text NOT NULL,
  status           text NOT NULL CHECK (status IN ('SENDING', 'ACCEPTED', 'REJECTED', 'UNKNOWN', 'SKIPPED')),
  provider_ref     text,
  error_code       text,
  error_message    text,
  request_payload  jsonb,
  response_payload jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, job_id),
  CONSTRAINT fk_reminder_dispatches_outbox FOREIGN KEY (business_id, job_id)
    REFERENCES finos.outbox(business_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_reminder_dispatches_status
  ON finos.reminder_dispatches(business_id, status);

CREATE INDEX IF NOT EXISTS idx_reminder_dispatches_token
  ON finos.reminder_dispatches(business_id, job_id, attempt_token);

-- Row Level Security
ALTER TABLE finos.reminder_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE finos.reminder_dispatches FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.reminder_dispatches;
CREATE POLICY tenant_isolation ON finos.reminder_dispatches
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

-- Grants: finos_app can SELECT, INSERT, UPDATE, but NEVER DELETE.
GRANT SELECT, INSERT, UPDATE ON finos.reminder_dispatches TO finos_app;
REVOKE DELETE ON finos.reminder_dispatches FROM finos_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON finos.reminder_dispatches TO finos_migrator;
