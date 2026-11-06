ALTER TABLE finos.invoices DROP CONSTRAINT IF EXISTS invoices_business_id_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS invoices_assigned_number_unique
  ON finos.invoices (business_id, number) WHERE number <> '';
