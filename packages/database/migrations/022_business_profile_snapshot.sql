-- 022_business_profile_snapshot.sql
-- Narrow tenant-scoped profile read for the workspace snapshot.
--
-- Migration 012 revokes finos.businesses from finos_app, so the runtime role
-- cannot join the profile while hydrating a workspace. This function is the
-- only profile surface the runtime needs: no parameter, one row, and the
-- tenant is taken from the transaction-local `finos.business_id` GUC.
-- SECURITY DEFINER plus a fixed search_path keeps the elevated read scoped.

CREATE OR REPLACE FUNCTION finos.current_business_profile()
RETURNS TABLE (
  id uuid,
  name text,
  legal_name text,
  gstin text,
  state_code text,
  address text,
  city text,
  state text,
  place_of_supply text,
  upi_id text,
  invoice_prefix text,
  financial_year_start_month integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finos, pg_temp
AS $$
  SELECT b.id,
         b.name,
         b.legal_name,
         b.gstin,
         b.state_code,
         b.address,
         b.city,
         b.state,
         b.place_of_supply,
         b.upi_id,
         b.invoice_prefix,
         b.financial_year_start_month
    FROM finos.businesses b
   WHERE b.id = current_setting('finos.business_id', true)::uuid
$$;

REVOKE ALL ON FUNCTION finos.current_business_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finos.current_business_profile() TO finos_app;
