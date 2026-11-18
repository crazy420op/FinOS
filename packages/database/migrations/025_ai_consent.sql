-- 025_ai_consent.sql
-- Durable, per-business AI consent and bounded narration usage counters.
--
-- The owner's narration/provider consent is a durable business record, not a
-- client constant or an in-process flag. Every table here is RLS-forced and
-- tenant-scoped by the transaction-local finos.business_id GUC, exactly like
-- every other financial table. Grants go only to the runtime role finos_app
-- and the migration role finos_migrator; the identity role never touches
-- these tables. No role here gains BYPASSRLS.
--
-- Consent revocation is an UPDATE back to the defaults: the record and its
-- version history are kept (the audit trail lives in finos.audit_events,
-- which finos_app can only append to). The runtime role gets no DELETE.
--
-- Narration egress is category/locale only. egress_classes records the
-- disclosed categories the owner consented to; a CHECK keeps it a subset of
-- the allowlist so a future data class needs a migration, not a UI toggle.

CREATE TABLE IF NOT EXISTS finos.ai_consent (
  business_id       uuid NOT NULL REFERENCES finos.businesses(id) ON DELETE CASCADE,
  narration_enabled boolean NOT NULL DEFAULT false,
  provider_enabled  boolean NOT NULL DEFAULT false,
  egress_classes    text[] NOT NULL DEFAULT '{}',
  model_id          text,
  updated_by        uuid,
  version           integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id),
  -- The provider exists to narrate; enabling it without narration consent is
  -- a contradictory state.
  CONSTRAINT ai_consent_provider_implies_narration
    CHECK (provider_enabled = false OR narration_enabled = true),
  -- Only the disclosed minimal egress classes may be consented to. Adding a
  -- new data class is a schema change, reviewed like one.
  CONSTRAINT ai_consent_egress_allowlist
    CHECK (egress_classes <@ ARRAY['category', 'locale']::text[]),
  -- A consented provider must name the pinned model it will use.
  CONSTRAINT ai_consent_model_when_provider
    CHECK (provider_enabled = false OR model_id IS NOT NULL)
);

ALTER TABLE finos.ai_consent ENABLE ROW LEVEL SECURITY;
ALTER TABLE finos.ai_consent FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.ai_consent;
CREATE POLICY tenant_isolation ON finos.ai_consent
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

-- No auth identity, no PUBLIC grants. Only the app runtime role reads and
-- updates consent; it never deletes (revocation is an audited UPDATE).
REVOKE ALL ON finos.ai_consent FROM PUBLIC;
REVOKE ALL ON finos.ai_consent FROM finos_identity;
GRANT SELECT, INSERT, UPDATE ON finos.ai_consent TO finos_app;
REVOKE DELETE ON finos.ai_consent FROM finos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON finos.ai_consent TO finos_migrator;

-- Per-business, per-capability usage counters, one row per Kolkata day.
-- Consuming budget is a single atomic statement (INSERT ... ON CONFLICT ...
-- DO UPDATE ... WHERE), so two concurrent requests cannot both pass a cap
-- that has room for only one. Counters are bounded by design: one row per
-- capability per day, and product policy fixes the caps in code.
CREATE TABLE IF NOT EXISTS finos.ai_usage (
  business_id uuid NOT NULL REFERENCES finos.businesses(id) ON DELETE CASCADE,
  capability  text NOT NULL CHECK (capability IN ('signals', 'narration', 'debug')),
  day         date NOT NULL,
  uses        integer NOT NULL DEFAULT 0,
  failures    integer NOT NULL DEFAULT 0,
  tokens      bigint NOT NULL DEFAULT 0,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, capability, day)
);

ALTER TABLE finos.ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE finos.ai_usage FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON finos.ai_usage;
CREATE POLICY tenant_isolation ON finos.ai_usage
  USING (business_id = current_setting('finos.business_id', true)::uuid)
  WITH CHECK (business_id = current_setting('finos.business_id', true)::uuid);

REVOKE ALL ON finos.ai_usage FROM PUBLIC;
REVOKE ALL ON finos.ai_usage FROM finos_identity;
GRANT SELECT, INSERT, UPDATE ON finos.ai_usage TO finos_app;
REVOKE DELETE ON finos.ai_usage FROM finos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON finos.ai_usage TO finos_migrator;
