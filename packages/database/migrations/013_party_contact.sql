-- Party contact details used by reminder delivery and the party screens.
ALTER TABLE finos.parties ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE finos.parties ADD COLUMN IF NOT EXISTS email text;
