-- Party credit terms and item reorder levels surfaced by the UI.
ALTER TABLE finos.parties ADD COLUMN IF NOT EXISTS credit_days integer NOT NULL DEFAULT 0;
ALTER TABLE finos.items ADD COLUMN IF NOT EXISTS reorder_level numeric(14,3) NOT NULL DEFAULT 0;
