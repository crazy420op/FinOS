-- Login normalizes email case. Enforce the same identity rule at insertion.
-- Fail rather than choosing or deleting an account if existing data conflicts.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM finos.users GROUP BY lower(email) HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Case-insensitive duplicate user emails exist; resolve account ownership before applying migration 017';
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS users_email_case_insensitive_unique
  ON finos.users (lower(email));
