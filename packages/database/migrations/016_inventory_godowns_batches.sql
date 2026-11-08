-- 016_inventory_godowns_batches.sql - Multi-Godown Inventory, Batches, Reservations, and Transfers
-- Extends locations with code/kind/is_default/address and introduces normalized tables for
-- batches, batch balances/costings, stock reservations, stock transfers, and movement linkage.

-- 1. Extend finos.locations
ALTER TABLE finos.locations ADD COLUMN IF NOT EXISTS code text;
ALTER TABLE finos.locations ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'WAREHOUSE' CHECK (kind IN ('WAREHOUSE', 'STORE', 'TRANSIT', 'QUARANTINE', 'OTHER'));
ALTER TABLE finos.locations ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false;
ALTER TABLE finos.locations ADD COLUMN IF NOT EXISTS address jsonb;

CREATE INDEX IF NOT EXISTS idx_locations_business_code ON finos.locations(business_id, code);
CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_one_active_default
  ON finos.locations(business_id) WHERE is_default = true AND active = true;

-- 2. Batches
CREATE TABLE IF NOT EXISTS finos.batches (
  id                  uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id         uuid NOT NULL REFERENCES finos.businesses(id),
  item_id             uuid NOT NULL,
  batch_number        text NOT NULL,
  manufacturing_date  date,
  expiry_date         date,
  status              text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'QUARANTINED', 'DEPLETED')),
  attributes          jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, item_id, batch_number),
  FOREIGN KEY (business_id, item_id) REFERENCES finos.items(business_id, id)
);

-- 3. Batch costings / balances
CREATE TABLE IF NOT EXISTS finos.batch_costings (
  business_id         uuid NOT NULL REFERENCES finos.businesses(id),
  item_id             uuid NOT NULL,
  location_id         uuid NOT NULL,
  batch_id            uuid NOT NULL,
  quantity            numeric(20,6) NOT NULL DEFAULT 0,
  value_paise         bigint NOT NULL DEFAULT 0,
  updated_at          date NOT NULL,
  PRIMARY KEY (business_id, item_id, location_id, batch_id),
  CHECK (quantity >= 0),
  CHECK (value_paise >= 0),
  FOREIGN KEY (business_id, item_id) REFERENCES finos.items(business_id, id),
  FOREIGN KEY (business_id, location_id) REFERENCES finos.locations(business_id, id),
  FOREIGN KEY (business_id, batch_id) REFERENCES finos.batches(business_id, id)
);

-- 4. Stock allocations / reservations
CREATE TABLE IF NOT EXISTS finos.stock_reservations (
  id                  uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id         uuid NOT NULL REFERENCES finos.businesses(id),
  item_id             uuid NOT NULL,
  location_id         uuid NOT NULL,
  batch_id            uuid,
  quantity            numeric(20,6) NOT NULL,
  reserved_for_type   text NOT NULL,
  reserved_for_id     text NOT NULL,
  status              text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FULFILLED', 'RELEASED', 'CANCELLED')),
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz,
  PRIMARY KEY (business_id, id),
  CHECK (quantity > 0),
  FOREIGN KEY (business_id, item_id) REFERENCES finos.items(business_id, id),
  FOREIGN KEY (business_id, location_id) REFERENCES finos.locations(business_id, id),
  FOREIGN KEY (business_id, batch_id) REFERENCES finos.batches(business_id, id)
);

-- 5. Stock transfers and transfer lines
CREATE TABLE IF NOT EXISTS finos.stock_transfers (
  id                  uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id         uuid NOT NULL REFERENCES finos.businesses(id),
  transfer_number     text NOT NULL,
  source_location_id  uuid NOT NULL,
  target_location_id  uuid NOT NULL,
  status              text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED')),
  transfer_date       date NOT NULL,
  shipped_at          timestamptz,
  received_at         timestamptz,
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, transfer_number),
  FOREIGN KEY (business_id, source_location_id) REFERENCES finos.locations(business_id, id),
  FOREIGN KEY (business_id, target_location_id) REFERENCES finos.locations(business_id, id)
  ,CHECK (source_location_id <> target_location_id)
);

CREATE TABLE IF NOT EXISTS finos.stock_transfer_lines (
  id                  uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id         uuid NOT NULL REFERENCES finos.businesses(id),
  transfer_id         uuid NOT NULL,
  item_id             uuid NOT NULL,
  batch_id            uuid,
  quantity            numeric(20,6) NOT NULL,
  received_quantity   numeric(20,6) NOT NULL DEFAULT 0,
  unit_value_paise    bigint NOT NULL DEFAULT 0,
  total_value_paise   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, id),
  CHECK (quantity > 0),
  CHECK (received_quantity >= 0 AND received_quantity <= quantity),
  CHECK (unit_value_paise >= 0),
  CHECK (total_value_paise >= 0),
  FOREIGN KEY (business_id, transfer_id) REFERENCES finos.stock_transfers(business_id, id) ON DELETE CASCADE,
  FOREIGN KEY (business_id, item_id) REFERENCES finos.items(business_id, id),
  FOREIGN KEY (business_id, batch_id) REFERENCES finos.batches(business_id, id)
);

-- 6. Stock movement batch/transfer columns
ALTER TABLE finos.stock_movements ADD COLUMN IF NOT EXISTS batch_id uuid;
ALTER TABLE finos.stock_movements ADD COLUMN IF NOT EXISTS transfer_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stock_movements_batch_fk'
  ) THEN
    ALTER TABLE finos.stock_movements
      ADD CONSTRAINT stock_movements_batch_fk
      FOREIGN KEY (business_id, batch_id) REFERENCES finos.batches(business_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stock_movements_transfer_fk'
  ) THEN
    ALTER TABLE finos.stock_movements
      ADD CONSTRAINT stock_movements_transfer_fk
      FOREIGN KEY (business_id, transfer_id) REFERENCES finos.stock_transfers(business_id, id) NOT VALID;
  END IF;
END $$;

-- 7. Indexes
CREATE INDEX IF NOT EXISTS idx_batches_item_exp ON finos.batches(business_id, item_id, expiry_date, status);
CREATE INDEX IF NOT EXISTS idx_batch_costings_lookup ON finos.batch_costings(business_id, location_id, item_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_stock_reservations_lookup ON finos.stock_reservations(business_id, item_id, location_id, status);
CREATE INDEX IF NOT EXISTS idx_stock_transfers_status ON finos.stock_transfers(business_id, status);
CREATE INDEX IF NOT EXISTS idx_stock_transfer_lines_transfer ON finos.stock_transfer_lines(business_id, transfer_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_batch ON finos.stock_movements(business_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_transfer ON finos.stock_movements(business_id, transfer_id);

-- 8. Row Level Security & Grants
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'batches', 'batch_costings', 'stock_reservations', 'stock_transfers', 'stock_transfer_lines'
  ] LOOP
    EXECUTE format('ALTER TABLE finos.%I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON finos.%I;', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON finos.%I USING (business_id = current_setting(''finos.business_id'', true)::uuid) WITH CHECK (business_id = current_setting(''finos.business_id'', true)::uuid);', t);
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON finos.batches, finos.batch_costings, finos.stock_reservations, finos.stock_transfers, finos.stock_transfer_lines TO finos_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON finos.batches, finos.batch_costings, finos.stock_reservations, finos.stock_transfers, finos.stock_transfer_lines TO finos_app;

-- 9. Idempotent DEFAULT-batch and default-location backfill
-- 9a. Ensure at least one default location exists per business with locations
WITH ranked_locs AS (
  SELECT business_id, id,
         ROW_NUMBER() OVER (PARTITION BY business_id ORDER BY id ASC) as rn
  FROM finos.locations
  WHERE active = true
)
UPDATE finos.locations l
SET is_default = true
FROM ranked_locs r
WHERE l.business_id = r.business_id AND l.id = r.id AND r.rn = 1
  AND NOT EXISTS (
    SELECT 1 FROM finos.locations def
    WHERE def.business_id = l.business_id AND def.is_default = true
  );

-- 9b. Create a DEFAULT batch for every item
INSERT INTO finos.batches (id, business_id, item_id, batch_number, status, created_at, updated_at)
SELECT
  gen_random_uuid(),
  i.business_id,
  i.id,
  'DEFAULT',
  'ACTIVE',
  now(),
  now()
FROM finos.items i
ON CONFLICT (business_id, item_id, batch_number) DO NOTHING;

-- 9c. Backfill batch_costings from existing costing_records pointing to the DEFAULT batch
INSERT INTO finos.batch_costings (business_id, item_id, location_id, batch_id, quantity, value_paise, updated_at)
SELECT
  c.business_id,
  c.item_id,
  c.location_id,
  b.id,
  c.quantity,
  c.value_paise,
  c.updated_at
FROM finos.costing_records c
JOIN finos.batches b ON b.business_id = c.business_id AND b.item_id = c.item_id AND b.batch_number = 'DEFAULT'
ON CONFLICT (business_id, item_id, location_id, batch_id) DO NOTHING;

-- 9d. Link unassigned stock movements to their item's DEFAULT batch
UPDATE finos.stock_movements m
SET batch_id = b.id
FROM finos.batches b
WHERE m.batch_id IS NULL
  AND b.business_id = m.business_id
  AND b.item_id = m.item_id
  AND b.batch_number = 'DEFAULT';
