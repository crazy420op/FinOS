-- Migration 028: job-scoped worker database role.
-- A compiled worker only enrols/claims/finishes outbox deliveries and records
-- audited operator recovery through the scoped HTTP endpoint. It must not
-- inherit the web application's accounting grants.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'finos_worker') THEN
    CREATE ROLE finos_worker NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

ALTER ROLE finos_worker NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
-- No demo credential is installed; operators set a unique password after the
-- first migration, exactly as for the web runtime roles.
ALTER ROLE finos_worker PASSWORD NULL;
ALTER ROLE finos_worker SET row_security = on;
REVOKE finos_app FROM finos_worker;
REVOKE finos_identity FROM finos_worker;

-- Tenant policies remain in force for this role: outbox and outbox_delivery
-- use the finos.business_id GUC set by Db.withBusiness.
ALTER TABLE finos.outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE finos.outbox_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE finos.outbox_delivery FORCE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA finos TO finos_worker;

-- Read eligible messages, then update delivery records (enrol, lease, finish).
GRANT SELECT ON finos.outbox TO finos_worker;
GRANT SELECT, INSERT, UPDATE ON finos.outbox_delivery TO finos_worker;

-- Operator requeue writes one audited recovery entry and publishes the version.
GRANT SELECT, INSERT ON finos.audit_events TO finos_worker;
-- The audited requeue reads and increments the workspace version.
GRANT SELECT, UPDATE ON finos.business_state TO finos_worker;

-- The outbox is append-only for the producer, not the consumer. No delivery
-- row may be deleted and no accounting table may be written by this role.
REVOKE INSERT, UPDATE, DELETE ON finos.outbox FROM finos_worker;
REVOKE DELETE ON finos.outbox_delivery FROM finos_worker;
REVOKE UPDATE, DELETE ON finos.audit_events FROM finos_worker;
REVOKE INSERT, DELETE ON finos.business_state FROM finos_worker;
REVOKE INSERT, UPDATE, DELETE ON finos.journals FROM finos_worker;
REVOKE INSERT, UPDATE, DELETE ON finos.journal_lines FROM finos_worker;
REVOKE INSERT, UPDATE, DELETE ON finos.invoices FROM finos_worker;
REVOKE INSERT, UPDATE, DELETE ON finos.bills FROM finos_worker;
REVOKE INSERT, UPDATE, DELETE ON finos.payment_requests FROM finos_worker;
REVOKE INSERT, UPDATE, DELETE ON finos.receipts FROM finos_worker;
REVOKE INSERT, UPDATE, DELETE ON finos.allocations FROM finos_worker;
