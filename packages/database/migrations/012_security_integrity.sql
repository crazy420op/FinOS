-- Security and child-row integrity hardening.

ALTER TABLE finos.api_keys
  ADD COLUMN IF NOT EXISTS permissions text[] NOT NULL DEFAULT ARRAY[
    'dashboard.view','sales.view','purchases.view','collect.view','bank.view',
    'reports.view','gst.view','imports.view','settings.view','audit.view'
  ]::text[];

-- Identity metadata is accessed only through finos_identity (BYPASSRLS).
ALTER TABLE finos.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE finos.businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE finos.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE finos.sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS identity_only ON finos.users;
DROP POLICY IF EXISTS tenant_isolation ON finos.businesses;
DROP POLICY IF EXISTS tenant_isolation ON finos.memberships;
DROP POLICY IF EXISTS tenant_isolation ON finos.sessions;
CREATE POLICY identity_only ON finos.users USING (false) WITH CHECK (false);
CREATE POLICY tenant_isolation ON finos.businesses
  USING (id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (id = current_setting('finos.business_id', true)::uuid);
CREATE POLICY tenant_isolation ON finos.memberships
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);
CREATE POLICY tenant_isolation ON finos.sessions
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);
REVOKE ALL ON finos.users, finos.businesses, finos.memberships, finos.sessions,
  finos.api_keys, finos.app_settings, finos.invoice_irns FROM finos_app;

-- Provider ingress needs a dedicated future service role. The tenant app role
-- cannot safely access a table without a tenant key.
DROP POLICY IF EXISTS service_ingress ON finos.webhook_inbox;
CREATE POLICY deny_tenant_app ON finos.webhook_inbox USING (false) WITH CHECK (false);
REVOKE ALL ON finos.webhook_inbox FROM finos_app;

-- Preserve invoice presentation/order and allow authoritative child replacement.
ALTER TABLE finos.invoice_lines ADD COLUMN IF NOT EXISTS line_order integer NOT NULL DEFAULT 0;
GRANT DELETE ON finos.party_addresses, finos.invoice_lines TO finos_app;

-- Core document references must not dangle. NOT VALID keeps the migration safe
-- for legacy databases; new writes are enforced immediately.
ALTER TABLE finos.invoices DROP CONSTRAINT IF EXISTS invoices_buyer_party_fk;
ALTER TABLE finos.invoices ADD CONSTRAINT invoices_buyer_party_fk
  FOREIGN KEY (business_id, buyer_party_id) REFERENCES finos.parties(business_id, id) NOT VALID;
ALTER TABLE finos.journals DROP CONSTRAINT IF EXISTS journals_reversal_fk;
ALTER TABLE finos.journals ADD CONSTRAINT journals_reversal_fk
  FOREIGN KEY (business_id, reversal_of) REFERENCES finos.journals(business_id, id) NOT VALID;
ALTER TABLE finos.bills DROP CONSTRAINT IF EXISTS bills_purchase_order_fk;
ALTER TABLE finos.bills ADD CONSTRAINT bills_purchase_order_fk
  FOREIGN KEY (business_id, purchase_order_id) REFERENCES finos.purchase_orders(business_id, id) NOT VALID;
