CREATE TABLE IF NOT EXISTS finos.invoice_irns (
  business_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  irn text NOT NULL,
  ack_no text NOT NULL,
  ack_dt timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, invoice_id),
  FOREIGN KEY (business_id, invoice_id) REFERENCES finos.invoices(business_id, id)
);
ALTER TABLE finos.invoice_irns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON finos.invoice_irns;
CREATE POLICY tenant_isolation ON finos.invoice_irns
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON finos.invoice_irns TO finos_app;
