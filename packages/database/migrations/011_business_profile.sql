ALTER TABLE finos.businesses ADD COLUMN IF NOT EXISTS city text;
ALTER TABLE finos.businesses ADD COLUMN IF NOT EXISTS financial_year_start_month integer NOT NULL DEFAULT 4
  CHECK (financial_year_start_month BETWEEN 1 AND 12);

UPDATE finos.businesses
SET city = NULLIF(btrim(split_part(address, ',', 2)), '')
WHERE city IS NULL AND address LIKE '%,%';
