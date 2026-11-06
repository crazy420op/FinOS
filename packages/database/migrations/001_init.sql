-- =============================================================================
-- finOS — initial schema (R1 core)
-- PostgreSQL 15+. Money is integer paise (BIGINT); quantity and unit price are
-- NUMERIC(20,6). All tenant tables carry business_id and are protected by
-- row-level security keyed on the finos.business_id GUC.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Roles. The runtime role must not own protected tables nor BYPASSRLS.
-- Migrations run under finos_migrator; the application connects as finos_app.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'finos_migrator') THEN
    CREATE ROLE finos_migrator LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'finos_app') THEN
    CREATE ROLE finos_app LOGIN;
  END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS finos;
GRANT USAGE ON SCHEMA finos TO finos_app;

-- =============================================================================
-- Identity and organisation
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  display_name  text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS finos.businesses (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legal_name    text NOT NULL,
  gstin         text,
  state_code    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS finos.memberships (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  user_id       uuid NOT NULL REFERENCES finos.users(id),
  role          text NOT NULL CHECK (role IN ('OWNER','ACCOUNTANT','STAFF','SUPPORT')),
  status        text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED','REVOKED')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, user_id)
);

CREATE TABLE IF NOT EXISTS finos.sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES finos.users(id),
  business_id   uuid REFERENCES finos.businesses(id),
  token_hash    text NOT NULL,
  csrf_token    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz,
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  ip            inet,
  user_agent    text,
  UNIQUE (token_hash)
);

-- =============================================================================
-- Configuration
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.tax_registrations (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  gstin         text NOT NULL,
  registration_type text NOT NULL DEFAULT 'REGULAR',
  state_code    text NOT NULL,
  effective_from date NOT NULL,
  effective_to  date,
  PRIMARY KEY (business_id, gstin)
);

CREATE TABLE IF NOT EXISTS finos.financial_years (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  label         text NOT NULL,
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  PRIMARY KEY (business_id, label)
);

CREATE TABLE IF NOT EXISTS finos.accounting_periods (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  period_key    text NOT NULL,             -- "YYYY-MM"
  financial_year text NOT NULL,
  status        text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  closed_at     timestamptz,
  closed_by     uuid,
  close_reason  text,
  PRIMARY KEY (business_id, period_key)
);

CREATE TABLE IF NOT EXISTS finos.document_series (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  document_type text NOT NULL,
  prefix        text NOT NULL DEFAULT '',
  next_number   bigint NOT NULL DEFAULT 1,
  financial_year text NOT NULL,
  UNIQUE (business_id, document_type, financial_year)
);

-- =============================================================================
-- Parties
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.parties (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  name          text NOT NULL,
  gstin         text,
  kind          text NOT NULL CHECK (kind IN ('CUSTOMER','SUPPLIER','BOTH')),
  terms         text,
  active        boolean NOT NULL DEFAULT true,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.party_addresses (
  business_id   uuid NOT NULL,
  party_id      uuid NOT NULL,
  line1         text NOT NULL,
  line2         text,
  city          text NOT NULL,
  state_code    text NOT NULL,
  pincode       text NOT NULL,
  PRIMARY KEY (business_id, party_id, line1, city, pincode),
  FOREIGN KEY (business_id, party_id) REFERENCES finos.parties(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.beneficiary_versions (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL,
  party_id      uuid NOT NULL,
  version       integer NOT NULL,
  status        text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED','REVOKED')),
  account_number_masked text NOT NULL,
  ifsc          text NOT NULL,
  holder_name   text NOT NULL,
  bank_name     text,
  approved_at   timestamptz,
  approved_by   uuid,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, party_id) REFERENCES finos.parties(business_id, id),
  UNIQUE (business_id, party_id, version)
);

-- =============================================================================
-- Catalogue
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.tax_categories (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  name          text NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.items (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  sku           text NOT NULL,
  name          text NOT NULL,
  hsn           text NOT NULL,
  base_unit     text NOT NULL DEFAULT 'NOS',
  tax_category_id uuid NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  version       integer NOT NULL DEFAULT 1,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, sku),
  FOREIGN KEY (business_id, tax_category_id) REFERENCES finos.tax_categories(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.unit_conversions (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  item_id       uuid NOT NULL,
  from_unit     text NOT NULL,
  to_unit       text NOT NULL,
  factor        numeric(20,6) NOT NULL,
  PRIMARY KEY (business_id, item_id, from_unit, to_unit)
);

-- =============================================================================
-- Accounting: accounts, journals, journal lines
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.accounts (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  code          text NOT NULL,
  name          text NOT NULL,
  type          text NOT NULL CHECK (type IN ('ASSET','LIABILITY','EQUITY','INCOME','EXPENSE')),
  control_flag  text,
  normal_side   text NOT NULL CHECK (normal_side IN ('DEBIT','CREDIT')),
  active        boolean NOT NULL DEFAULT true,
  meta          jsonb,
  PRIMARY KEY (business_id, code)
);

CREATE TABLE IF NOT EXISTS finos.journals (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  source_kind   text NOT NULL,
  source_id     text NOT NULL,
  source_action text NOT NULL,
  effective_date date NOT NULL,
  period_key    text NOT NULL,
  reversal_of   uuid,
  description   text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid,
  PRIMARY KEY (business_id, id),
  -- A source/action can produce its financial effect only once.
  UNIQUE (business_id, source_kind, source_id, source_action)
);

CREATE TABLE IF NOT EXISTS finos.journal_lines (
  business_id   uuid NOT NULL,
  journal_id    uuid NOT NULL,
  seq           integer NOT NULL,
  account       text NOT NULL,
  debit_paise   bigint NOT NULL DEFAULT 0 CHECK (debit_paise >= 0),
  credit_paise  bigint NOT NULL DEFAULT 0 CHECK (credit_paise >= 0),
  party_id      uuid,
  description   text,
  PRIMARY KEY (business_id, journal_id, seq),
  FOREIGN KEY (business_id, journal_id) REFERENCES finos.journals(business_id, id),
  FOREIGN KEY (business_id, account) REFERENCES finos.accounts(business_id, code),
  CHECK ((debit_paise = 0) <> (credit_paise = 0))
);

-- =============================================================================
-- Sales
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.invoices (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  series_id     uuid,
  number        text NOT NULL DEFAULT '',
  status        text NOT NULL CHECK (status IN ('DRAFT','VALIDATED','POSTED','CANCELLED')),
  version       integer NOT NULL DEFAULT 1,
  buyer_party_id uuid NOT NULL,
  buyer_snapshot jsonb,
  place_of_supply text NOT NULL,
  supply_type   text NOT NULL CHECK (supply_type IN ('INTRASTATE','INTERSTATE')),
  invoice_date  date NOT NULL,
  due_date      date,
  taxable_paise bigint NOT NULL DEFAULT 0,
  tax_paise     bigint NOT NULL DEFAULT 0,
  total_paise   bigint NOT NULL DEFAULT 0,
  posted_at     timestamptz,
  cancelled_at  timestamptz,
  cancellation_reason text,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, number)
);

CREATE TABLE IF NOT EXISTS finos.invoice_lines (
  business_id   uuid NOT NULL,
  invoice_id    uuid NOT NULL,
  id            uuid NOT NULL,
  item_id       uuid,
  description   text NOT NULL,
  hsn           text NOT NULL,
  quantity      numeric(20,6) NOT NULL,
  unit          text NOT NULL,
  unit_price    numeric(20,6) NOT NULL,
  discount_rate numeric(20,6) NOT NULL DEFAULT 0,
  taxable_paise bigint NOT NULL DEFAULT 0,
  tax_paise     bigint NOT NULL DEFAULT 0,
  total_paise   bigint NOT NULL DEFAULT 0,
  cogs_paise    bigint,
  PRIMARY KEY (business_id, invoice_id, id),
  FOREIGN KEY (business_id, invoice_id) REFERENCES finos.invoices(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.credit_notes (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  number        text NOT NULL,
  status        text NOT NULL CHECK (status IN ('POSTED','CANCELLED')),
  invoice_id    uuid NOT NULL,
  buyer_party_id uuid NOT NULL,
  business_date date NOT NULL,
  reason        text NOT NULL,
  taxable_paise bigint NOT NULL DEFAULT 0,
  tax_paise     bigint NOT NULL DEFAULT 0,
  total_paise   bigint NOT NULL DEFAULT 0,
  posted_at     timestamptz,
  created_by    uuid,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, number),
  FOREIGN KEY (business_id, invoice_id) REFERENCES finos.invoices(business_id, id),
  FOREIGN KEY (business_id, buyer_party_id) REFERENCES finos.parties(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.credit_note_lines (
  business_id   uuid NOT NULL,
  credit_note_id uuid NOT NULL,
  id            uuid NOT NULL,
  invoice_id    uuid NOT NULL,
  invoice_line_id uuid NOT NULL,
  item_id       uuid,
  description   text NOT NULL,
  hsn           text NOT NULL,
  quantity      numeric(20,6) NOT NULL,
  unit          text NOT NULL,
  unit_price    numeric(20,6) NOT NULL,
  taxable_paise bigint NOT NULL DEFAULT 0,
  tax_paise     bigint NOT NULL DEFAULT 0,
  total_paise   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, credit_note_id, id),
  FOREIGN KEY (business_id, credit_note_id) REFERENCES finos.credit_notes(business_id, id),
  FOREIGN KEY (business_id, invoice_id, invoice_line_id) REFERENCES finos.invoice_lines(business_id, invoice_id, id)
);

-- =============================================================================
-- Purchasing
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.purchase_orders (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  number        text NOT NULL,
  status        text NOT NULL CHECK (status IN ('DRAFT','APPROVED','PARTLY_RECEIVED','RECEIVED','CLOSED','CANCELLED')),
  supplier_party_id uuid NOT NULL,
  order_date    date NOT NULL,
  version       integer NOT NULL DEFAULT 1,
  PRIMARY KEY (business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.bills (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  number        text NOT NULL,
  status        text NOT NULL CHECK (status IN ('POSTED','CANCELLED')),
  supplier_party_id uuid NOT NULL,
  supplier_ref  text,
  bill_date     date NOT NULL,
  due_date      date,
  purchase_order_id uuid,
  taxable_paise bigint NOT NULL DEFAULT 0,
  tax_paise     bigint NOT NULL DEFAULT 0,
  total_paise   bigint NOT NULL DEFAULT 0,
  posted_at     timestamptz,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, supplier_party_id, supplier_ref, bill_date),
  FOREIGN KEY (business_id, supplier_party_id) REFERENCES finos.parties(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.bill_lines (
  business_id   uuid NOT NULL,
  bill_id       uuid NOT NULL,
  id            uuid NOT NULL,
  item_id       uuid,
  description   text NOT NULL,
  hsn           text NOT NULL,
  quantity      numeric(20,6) NOT NULL,
  unit_price    numeric(20,6) NOT NULL,
  discount_rate numeric(20,6) NOT NULL DEFAULT 0,
  taxable_paise bigint NOT NULL DEFAULT 0,
  tax_paise     bigint NOT NULL DEFAULT 0,
  total_paise   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, bill_id, id),
  FOREIGN KEY (business_id, bill_id) REFERENCES finos.bills(business_id, id)
);

-- Confirmed supplier payments against bills (R1: recorded execution).
CREATE TABLE IF NOT EXISTS finos.bill_payments (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  bill_id       uuid NOT NULL,
  supplier_party_id uuid NOT NULL,
  amount_paise  bigint NOT NULL CHECK (amount_paise > 0),
  business_date date NOT NULL,
  method        text NOT NULL DEFAULT 'BANK_TRANSFER',
  bank_account_code text,
  reference     text,
  journal_id    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, bill_id) REFERENCES finos.bills(business_id, id),
  FOREIGN KEY (business_id, supplier_party_id) REFERENCES finos.parties(business_id, id)
);

-- Supplier returns credit inventory at original cost; cap at value on hand.
CREATE TABLE IF NOT EXISTS finos.purchase_returns (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  number        text NOT NULL,
  bill_id       uuid NOT NULL,
  supplier_party_id uuid NOT NULL,
  reason        text NOT NULL,
  business_date date NOT NULL,
  taxable_paise bigint NOT NULL DEFAULT 0,
  inventory_paise bigint NOT NULL DEFAULT 0,
  tax_paise     bigint NOT NULL DEFAULT 0,
  total_paise   bigint NOT NULL DEFAULT 0,
  posted_at     timestamptz,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, number),
  FOREIGN KEY (business_id, bill_id) REFERENCES finos.bills(business_id, id),
  FOREIGN KEY (business_id, supplier_party_id) REFERENCES finos.parties(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.purchase_return_lines (
  business_id   uuid NOT NULL,
  return_id     uuid NOT NULL,
  id            uuid NOT NULL,
  bill_id       uuid NOT NULL,
  bill_line_id  uuid NOT NULL,
  item_id       uuid,
  description   text NOT NULL,
  quantity      numeric(20,6) NOT NULL,
  taxable_paise bigint NOT NULL DEFAULT 0,
  inventory_paise bigint NOT NULL DEFAULT 0,
  tax_paise     bigint NOT NULL DEFAULT 0,
  total_paise   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, return_id, id),
  FOREIGN KEY (business_id, return_id) REFERENCES finos.purchase_returns(business_id, id),
  FOREIGN KEY (business_id, bill_id, bill_line_id) REFERENCES finos.bill_lines(business_id, bill_id, id)
);

-- =============================================================================
-- Payments
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.payment_requests (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  invoice_id    uuid NOT NULL,
  amount_paise  bigint NOT NULL,
  status        text NOT NULL CHECK (status IN ('CREATED','PENDING','SUCCEEDED','FAILED','EXPIRED')),
  provider_request_id text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, invoice_id) REFERENCES finos.invoices(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.receipts (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  method        text NOT NULL,
  amount_paise  bigint NOT NULL,
  status        text NOT NULL CHECK (status IN ('PENDING','CONFIRMED','FAILED','EXPIRED','REVERSED')),
  business_date date NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  provider_account_id text,
  provider_payment_id text,
  party_id      uuid,
  journal_id    uuid,
  reversed_by_receipt_id uuid,
  PRIMARY KEY (business_id, id),
  -- Provider payment IDs are scoped to the provider account, so replayed
  -- webhooks cannot create a second receipt for the same payment.
  UNIQUE (business_id, provider_account_id, provider_payment_id),
  FOREIGN KEY (business_id, party_id) REFERENCES finos.parties(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.receipt_evidence (
  business_id   uuid NOT NULL,
  receipt_id    uuid NOT NULL,
  kind          text NOT NULL,             -- WEBHOOK | CSV | BANK_STATEMENT | MANUAL
  content_hash  text NOT NULL,
  payload       jsonb,
  PRIMARY KEY (business_id, receipt_id, kind, content_hash),
  FOREIGN KEY (business_id, receipt_id) REFERENCES finos.receipts(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.allocations (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  receipt_id    uuid NOT NULL,
  amount_paise  bigint NOT NULL CHECK (amount_paise > 0),
  target_type   text NOT NULL CHECK (target_type IN ('INVOICE','ADVANCE')),
  target_id     uuid,
  party_id      uuid,
  business_date date NOT NULL,
  journal_id    uuid,
  reversed_by_allocation_id uuid,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, receipt_id) REFERENCES finos.receipts(business_id, id),
  FOREIGN KEY (business_id, party_id) REFERENCES finos.parties(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.refunds (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  amount_paise  bigint NOT NULL,
  reason        text NOT NULL,
  business_date date NOT NULL,
  party_id      uuid,
  receipt_id    uuid,
  journal_id    uuid,
  PRIMARY KEY (business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.settlements (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  provider_account_id text NOT NULL,
  reference     text,
  gross_paise   bigint NOT NULL,
  fee_paise     bigint NOT NULL DEFAULT 0,
  fee_tax_paise bigint NOT NULL DEFAULT 0,
  net_paise     bigint NOT NULL,
  business_date date NOT NULL,
  journal_id    uuid,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, reference)
);

-- Settlement item detail: which receipts the batch covers (batch settlements
-- must not be treated as a single customer's receipt).
CREATE TABLE IF NOT EXISTS finos.settlement_items (
  business_id   uuid NOT NULL,
  settlement_id uuid NOT NULL,
  receipt_id    uuid NOT NULL,
  amount_paise  bigint NOT NULL,
  PRIMARY KEY (business_id, settlement_id, receipt_id),
  FOREIGN KEY (business_id, settlement_id) REFERENCES finos.settlements(business_id, id),
  FOREIGN KEY (business_id, receipt_id) REFERENCES finos.receipts(business_id, id)
);

-- Provider fee lines beyond the flat fee (platform fee, GST on fee, etc.).
CREATE TABLE IF NOT EXISTS finos.provider_fees (
  business_id   uuid NOT NULL,
  settlement_id uuid NOT NULL,
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  kind          text NOT NULL,
  amount_paise  bigint NOT NULL,
  tax_paise     bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, settlement_id, id),
  FOREIGN KEY (business_id, settlement_id) REFERENCES finos.settlements(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.payout_proposals (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  supplier_party_id uuid NOT NULL,
  beneficiary_id uuid NOT NULL,
  amount_paise  bigint NOT NULL,
  status        text NOT NULL CHECK (status IN ('PROPOSED','APPROVED','EXECUTED','FAILED','UNKNOWN')),
  PRIMARY KEY (business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.payout_attempts (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  proposal_id   uuid NOT NULL,
  provider_attempt_id text,
  status        text NOT NULL CHECK (status IN ('PENDING','SUCCEEDED','FAILED','UNKNOWN')),
  PRIMARY KEY (business_id, id)
);

-- =============================================================================
-- Banking
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.bank_accounts (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  name          text NOT NULL,
  account_number_masked text NOT NULL,
  ifsc          text NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  PRIMARY KEY (business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.statement_imports (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  bank_account_id uuid NOT NULL,
  parser_version text NOT NULL,
  content_hash  text NOT NULL,
  imported_at   timestamptz NOT NULL DEFAULT now(),
  row_count     integer NOT NULL DEFAULT 0,
  duplicate     boolean NOT NULL DEFAULT false,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, bank_account_id) REFERENCES finos.bank_accounts(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.statement_rows (
  business_id   uuid NOT NULL,
  import_id     uuid NOT NULL,
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  seq           integer NOT NULL,
  value_date    date NOT NULL,
  reference     text,
  amount_paise  bigint NOT NULL,
  balance_paise bigint,
  status        text NOT NULL DEFAULT 'UNMATCHED' CHECK (status IN ('UNMATCHED','MATCHED','EXCLUDED')),
  matched_target_type text,
  matched_target_id   uuid,
  matched_at    timestamptz,
  exclude_reason text,
  PRIMARY KEY (business_id, import_id, id),
  FOREIGN KEY (business_id, import_id) REFERENCES finos.statement_imports(business_id, id)
);

-- Bank reconciliation matches: one bank movement can be matched only once.
CREATE TABLE IF NOT EXISTS finos.bank_matches (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  import_id     uuid NOT NULL,
  row_id        uuid NOT NULL,
  target_type   text NOT NULL CHECK (target_type IN ('SETTLEMENT','BILL_PAYMENT','RECEIPT','JOURNAL')),
  target_id     uuid NOT NULL,
  matched_at    timestamptz NOT NULL DEFAULT now(),
  matched_by    uuid,
  PRIMARY KEY (business_id, row_id),
  FOREIGN KEY (business_id, import_id, row_id) REFERENCES finos.statement_rows(business_id, import_id, id),
  UNIQUE (business_id, target_type, target_id)
);

-- =============================================================================
-- Stock
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.locations (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  name          text NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  PRIMARY KEY (business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.costing_records (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  item_id       uuid NOT NULL,
  location_id   uuid NOT NULL,
  quantity      numeric(20,6) NOT NULL DEFAULT 0,
  value_paise   bigint NOT NULL DEFAULT 0,
  updated_at    date NOT NULL,
  PRIMARY KEY (business_id, item_id, location_id),
  FOREIGN KEY (business_id, item_id) REFERENCES finos.items(business_id, id),
  FOREIGN KEY (business_id, location_id) REFERENCES finos.locations(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.stock_movements (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  item_id       uuid NOT NULL,
  location_id   uuid NOT NULL,
  quantity      numeric(20,6) NOT NULL,
  value_paise   bigint NOT NULL,
  source_kind   text NOT NULL,
  source_id     text NOT NULL,
  source_action text NOT NULL,
  business_date date NOT NULL,
  reason        text,
  PRIMARY KEY (business_id, id),
  -- One source/action movement; adjustment provenance is preserved on the row.
  UNIQUE (business_id, source_kind, source_id, source_action),
  FOREIGN KEY (business_id, item_id) REFERENCES finos.items(business_id, id),
  FOREIGN KEY (business_id, location_id) REFERENCES finos.locations(business_id, id)
);

-- =============================================================================
-- Tax
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.tax_rule_versions (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  tax_category_id uuid NOT NULL,
  supply_type   text NOT NULL CHECK (supply_type IN ('INTRASTATE','INTERSTATE')),
  effective_from date NOT NULL,
  effective_to  date,
  components    jsonb NOT NULL,
  source_note   text,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, tax_category_id) REFERENCES finos.tax_categories(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.document_tax_lines (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  document_type text NOT NULL,
  document_id   text NOT NULL,
  rule_id       uuid NOT NULL,
  supply_type   text NOT NULL,
  place_of_supply text NOT NULL,
  hsn           text NOT NULL,
  taxable_paise bigint NOT NULL,
  component     text NOT NULL,
  rate          numeric(20,6) NOT NULL,
  amount_paise  bigint NOT NULL,
  PRIMARY KEY (business_id, document_type, document_id, hsn, component),
  FOREIGN KEY (business_id, rule_id) REFERENCES finos.tax_rule_versions(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.gst_workpapers (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  return_type   text NOT NULL,             -- GSTR-1 | GSTR-3B
  period_key    text NOT NULL,
  status        text NOT NULL CHECK (status IN ('DRAFT','REVIEWED','SNAPSHOTTED')),
  payload       jsonb NOT NULL,
  reviewed_by   uuid,
  reviewed_at   timestamptz,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, return_type, period_key)
);

-- Reviewed/persisted snapshots preserve the source version; late adjustments
-- produce a new version rather than rewriting a submitted snapshot.
CREATE TABLE IF NOT EXISTS finos.gst_snapshots (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  kind          text NOT NULL CHECK (kind IN ('GSTR1','GSTR3B')),
  period_key    text NOT NULL,
  from_date     date NOT NULL,
  to_date       date NOT NULL,
  status        text NOT NULL DEFAULT 'PREPARED' CHECK (status IN ('PREPARED','REVIEWED')),
  generated_at  timestamptz NOT NULL DEFAULT now(),
  generated_by  uuid,
  reviewed_at   timestamptz,
  reviewed_by   uuid,
  taxable_paise bigint NOT NULL DEFAULT 0,
  tax_paise     bigint NOT NULL DEFAULT 0,
  net_payable_paise bigint NOT NULL DEFAULT 0,
  buckets       jsonb NOT NULL DEFAULT '[]',
  document_ids  jsonb NOT NULL DEFAULT '[]',
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, kind, period_key, generated_at)
);

-- =============================================================================
-- Migration / imports
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.import_batches (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  import_type   text NOT NULL DEFAULT 'OPENING',  -- OPENING | TALLY | BANK | CATALOGUE
  parser_version text NOT NULL,
  content_hash  text NOT NULL,
  status        text NOT NULL DEFAULT 'STAGED' CHECK (status IN ('STAGED','VALIDATED','COMMITTED','DISCARDED')),
  row_count     integer NOT NULL DEFAULT 0,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id)
);

-- Column mapping per batch/parser version: deterministic replay needs the
-- mapping stored alongside the source bytes.
CREATE TABLE IF NOT EXISTS finos.mapping_versions (
  business_id   uuid NOT NULL,
  batch_id      uuid NOT NULL,
  version       integer NOT NULL,
  mapping       jsonb NOT NULL,
  PRIMARY KEY (business_id, batch_id, version),
  FOREIGN KEY (business_id, batch_id) REFERENCES finos.import_batches(business_id, id)
);

-- Staged rows: each accepted row links to its result; rejected rows keep the
-- reason. Retry of an accepted batch cannot duplicate transactions.
CREATE TABLE IF NOT EXISTS finos.staged_rows (
  business_id   uuid NOT NULL,
  batch_id      uuid NOT NULL,
  row_number    integer NOT NULL,
  row_identity  text,
  payload       jsonb NOT NULL,
  status        text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','REJECTED')),
  error         text,
  result_id     text,
  PRIMARY KEY (business_id, batch_id, row_number),
  FOREIGN KEY (business_id, batch_id) REFERENCES finos.import_batches(business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.opening_items (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  type          text NOT NULL CHECK (type IN ('RECEIVABLE','PAYABLE')),
  party_id      uuid NOT NULL,
  reference     text NOT NULL,
  amount_paise  bigint NOT NULL,
  due_date      date NOT NULL,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, party_id) REFERENCES finos.parties(business_id, id)
);

-- =============================================================================
-- Platform
-- =============================================================================
CREATE TABLE IF NOT EXISTS finos.audit_events (
  id            text NOT NULL DEFAULT gen_random_uuid()::text,
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  actor_id      uuid,
  action        text NOT NULL,
  target_type   text NOT NULL,
  target_id     text NOT NULL,
  reason        text,
  before        jsonb,
  after         jsonb,
  correlation_id text,
  at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id)
);

CREATE TABLE IF NOT EXISTS finos.outbox (
  id            text NOT NULL DEFAULT gen_random_uuid()::text,
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  aggregate_type text NOT NULL,
  aggregate_id  text NOT NULL,
  event_type    text NOT NULL,
  payload       jsonb NOT NULL,
  sequence      bigint NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, sequence)
);

CREATE TABLE IF NOT EXISTS finos.jobs (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  business_id   uuid,
  kind          text NOT NULL,
  payload       jsonb NOT NULL,
  status        text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','RUNNING','DONE','FAILED','DEAD')),
  lease_until   timestamptz,
  attempts      integer NOT NULL DEFAULT 0,
  max_attempts  integer NOT NULL DEFAULT 5,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS finos.webhook_inbox (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  provider_account_id text NOT NULL,
  event_id      text NOT NULL,
  raw_body      bytea NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed     boolean NOT NULL DEFAULT false,
  PRIMARY KEY (provider_account_id, event_id)
);

CREATE TABLE IF NOT EXISTS finos.idempotency_records (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  operation     text NOT NULL,
  key           text NOT NULL,
  request_hash  text NOT NULL,
  response      jsonb NOT NULL,
  expires_at    timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, operation, key)
);

CREATE TABLE IF NOT EXISTS finos.sync_changes (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  sequence      bigint NOT NULL,
  entity_type   text NOT NULL,
  entity_id     text NOT NULL,
  op            text NOT NULL CHECK (op IN ('UPSERT','DELETE')),
  tombstone     boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, sequence)
);

-- Attachments (receipt evidence, invoice PDFs, import files). Object-storage
-- paths are not access control: reads go through scoped, short-lived links.
CREATE TABLE IF NOT EXISTS finos.attachments (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  target_type   text NOT NULL,
  target_id     text NOT NULL,
  kind          text NOT NULL,
  storage_key   text NOT NULL,
  content_type  text NOT NULL,
  byte_size     bigint NOT NULL,
  content_hash  text,
  uploaded_by   uuid,
  uploaded_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id)
);

-- Pilot entitlements are recorded manually; automated subscription billing is R2.
CREATE TABLE IF NOT EXISTS finos.subscriptions (
  business_id   uuid NOT NULL REFERENCES finos.businesses(id),
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  plan          text NOT NULL,
  status        text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','GRACE','SUSPENDED','CANCELLED')),
  entitled_by   text,
  effective_from date NOT NULL,
  effective_to  date,
  PRIMARY KEY (business_id, id)
);

-- =============================================================================
-- Row-level security on tenant tables. USING filters reads; WITH CHECK blocks
-- inserts/updates that would write a row outside the caller's tenant. The app
-- role has no BYPASSRLS, so both clauses are enforced by the database itself.
-- =============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'tax_registrations','financial_years','accounting_periods','document_series',
    'parties','party_addresses','beneficiary_versions',
    'tax_categories','items','unit_conversions',
    'accounts','journals','journal_lines',
    'invoices','invoice_lines','credit_notes','credit_note_lines',
    'purchase_orders','bills','bill_lines','bill_payments','purchase_returns','purchase_return_lines',
    'payment_requests','receipts','receipt_evidence','allocations','refunds',
    'settlements','settlement_items','provider_fees','payout_proposals','payout_attempts',
    'bank_accounts','statement_imports','statement_rows','bank_matches',
    'locations','costing_records','stock_movements',
    'tax_rule_versions','document_tax_lines','gst_workpapers','gst_snapshots',
    'import_batches','staged_rows','mapping_versions','opening_items',
    'audit_events','outbox','idempotency_records','sync_changes','attachments','subscriptions'
  ] LOOP
    EXECUTE format('ALTER TABLE finos.%I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON finos.%I USING (business_id = current_setting(''finos.business_id'', true)::uuid) WITH CHECK (business_id = current_setting(''finos.business_id'', true)::uuid);', t);
  END LOOP;

  -- finos.jobs has a nullable business_id (platform-wide jobs); only rows with
  -- a tenant are isolated.
  EXECUTE 'ALTER TABLE finos.jobs ENABLE ROW LEVEL SECURITY;';
  EXECUTE 'CREATE POLICY tenant_isolation ON finos.jobs USING (business_id IS NULL OR business_id = current_setting(''finos.business_id'', true)::uuid) WITH CHECK (business_id IS NULL OR business_id = current_setting(''finos.business_id'', true)::uuid);';

  -- finos.webhook_inbox is keyed by provider account, not business; access is
  -- mediated by the ingestion service which verifies the provider signature.
  EXECUTE 'ALTER TABLE finos.webhook_inbox ENABLE ROW LEVEL SECURITY;';
  EXECUTE 'CREATE POLICY service_ingress ON finos.webhook_inbox USING (true) WITH CHECK (true);';
END
$$;

-- Tenant context helper (the application sets the GUC transaction-locally).
CREATE OR REPLACE FUNCTION finos.set_business(b uuid) RETURNS void AS $$
BEGIN
  PERFORM set_config('finos.business_id', b::text, true);
END;
$$ LANGUAGE plpgsql;

-- =============================================================================
-- Grants. finos_app can SELECT/INSERT but NOT UPDATE/DELETE posted financial
-- records; it must not BYPASSRLS.
-- =============================================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA finos TO finos_migrator;
ALTER DEFAULT PRIVILEGES IN SCHEMA finos GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO finos_migrator;

-- App role: broad read, insert on append-only financial tables; no UPDATE/DELETE
-- on journals/journal_lines/audit_events/outbox.
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA finos TO finos_app;
REVOKE UPDATE, DELETE ON finos.journals FROM finos_app;
REVOKE UPDATE, DELETE ON finos.journal_lines FROM finos_app;
REVOKE UPDATE, DELETE ON finos.audit_events FROM finos_app;
REVOKE UPDATE, DELETE ON finos.outbox FROM finos_app;

ALTER ROLE finos_app SET row_security = on;

-- =============================================================================
-- Indexes (business_id first for tenant-local lookups).
-- =============================================================================
CREATE INDEX IF NOT EXISTS idx_journal_lines_business_account ON finos.journal_lines(business_id, account);
CREATE INDEX IF NOT EXISTS idx_journals_business_date ON finos.journals(business_id, effective_date);
CREATE INDEX IF NOT EXISTS idx_invoices_business_status_date ON finos.invoices(business_id, status, invoice_date);
CREATE INDEX IF NOT EXISTS idx_invoices_business_buyer ON finos.invoices(business_id, buyer_party_id);
CREATE INDEX IF NOT EXISTS idx_allocations_receipt ON finos.allocations(business_id, receipt_id);
CREATE INDEX IF NOT EXISTS idx_allocations_target ON finos.allocations(business_id, target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_allocations_party_open ON finos.allocations(business_id, party_id, target_type) WHERE reversed_by_allocation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_receipts_status ON finos.receipts(business_id, status);
CREATE INDEX IF NOT EXISTS idx_receipts_provider ON finos.receipts(business_id, provider_account_id, provider_payment_id);
CREATE INDEX IF NOT EXISTS idx_bills_supplier_date ON finos.bills(business_id, supplier_party_id, bill_date);
CREATE INDEX IF NOT EXISTS idx_bill_payments_bill ON finos.bill_payments(business_id, bill_id);
CREATE INDEX IF NOT EXISTS idx_statement_rows_status ON finos.statement_rows(business_id, status, value_date);
CREATE INDEX IF NOT EXISTS idx_bank_matches_target ON finos.bank_matches(business_id, target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_item ON finos.stock_movements(business_id, item_id, location_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_date ON finos.stock_movements(business_id, item_id, business_date);
CREATE INDEX IF NOT EXISTS idx_document_tax_lines_doc ON finos.document_tax_lines(business_id, document_type, document_id);
CREATE INDEX IF NOT EXISTS idx_gst_snapshots_period ON finos.gst_snapshots(business_id, kind, period_key);
CREATE INDEX IF NOT EXISTS idx_outbox_sequence ON finos.outbox(business_id, sequence);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON finos.jobs(status, lease_until);
CREATE INDEX IF NOT EXISTS idx_audit_events_target ON finos.audit_events(business_id, target_type, target_id, at);
CREATE INDEX IF NOT EXISTS idx_payment_requests_status ON finos.payment_requests(business_id, status);
CREATE INDEX IF NOT EXISTS idx_staged_rows_batch ON finos.staged_rows(business_id, batch_id, status);
CREATE INDEX IF NOT EXISTS idx_sync_changes_seq ON finos.sync_changes(business_id, sequence);
