-- Migration 019: Worker Artifacts Table and Grants
-- Stores binary outputs (such as generated invoice PDFs) produced by background workers.

CREATE TABLE IF NOT EXISTS finos.worker_artifacts (
  business_id   uuid NOT NULL,
  job_id        text NOT NULL,
  content_type  text NOT NULL DEFAULT 'application/pdf',
  byte_size     integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 10485760),
  artifact_data bytea NOT NULL,
  filename      text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, job_id),
  CONSTRAINT fk_worker_artifacts_outbox FOREIGN KEY (business_id, job_id)
    REFERENCES finos.outbox(business_id, id) ON DELETE CASCADE,
  CONSTRAINT check_artifact_byte_size CHECK (octet_length(artifact_data) <= 10485760)
);

CREATE INDEX IF NOT EXISTS idx_worker_artifacts_business_job
  ON finos.worker_artifacts(business_id, job_id);

-- Row Level Security
ALTER TABLE finos.worker_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE finos.worker_artifacts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.worker_artifacts;
CREATE POLICY tenant_isolation ON finos.worker_artifacts
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

-- Grants: finos_app can SELECT, INSERT, UPDATE, but NEVER DELETE.
GRANT SELECT, INSERT, UPDATE ON finos.worker_artifacts TO finos_app;
REVOKE DELETE ON finos.worker_artifacts FROM finos_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON finos.worker_artifacts TO finos_migrator;
