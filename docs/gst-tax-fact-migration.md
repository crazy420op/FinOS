# GST source-fact migration

## Problem

GST preparation consolidated source tax lines into one register row per
`(document type, document id, HSN)` before building rate buckets. A document
that sold two items with the same HSN at different GST rates therefore credited
**every** rate bucket with the whole consolidated HSN base. Totals looked right
while the rate-wise split was wrong, which is exactly the kind of error that
survives a visual review and reaches a filing workpaper.

The persisted `document_tax_lines` table also merged source lines by
`(document, HSN, component)` and kept only the first rate. A legacy row cannot
prove how its base was split across rates.

## Design

- `finos.document_tax_facts` (migration
  `021_gst_tax_facts.sql`) is an append-only table with one row per source
  fact, keyed by `(business_id, id)`.
- `MemoryStore.insertTaxFact` assigns the source UUID **before** the fact enters
  the change log. Memory, the change log, Postgres and hydration all reference
  the same identity.
- Each row stores `taxable_paise` and the exact serialized `tax_lines`
  (`{component, rate, amount}`) that produced it.
- The table keeps a composite FK to `tax_rule_versions (business_id, id)`,
  tenant RLS with `FORCE ROW LEVEL SECURITY`, and `SELECT, INSERT` only for
  `finos_app` (`UPDATE`/`DELETE` revoked).
- GST buckets are now attributed from the source facts **before** display
  consolidation. Consolidation still produces one display row per
  `(document, HSN)` and still owns register totals.
- The same-rate case remains correct: each source fact contributes its base to
  each of its components' buckets (for example CGST and SGST both receive the
  taxable base, which is expected because they are components of the same
  supply).
- Exempt/empty-tax facts stay in totals and produce no bucket. No rate is
  invented.

## Legacy rows

Legacy `document_tax_lines` rows are **not automatically backfilled**. Those
rows alone cannot establish the original rate split. Persisted invoice lines do
retain their own `taxable_paise` and `tax_lines`; purchase and adjustment records
can also retain line snapshots in `domain_records`. These are recovery evidence,
not proof that every historical document is complete and unchanged. Invoice
lines do not record the original tax-rule ID per line.

A recovery pass must validate document status, cancellation or adjustment
history, complete line coverage, original rule provenance, and agreement with
the ledger and retained legacy totals. It can then reconstruct only documents
whose original source evidence proves the split, recording provenance and a
complete replacement atomically. This migration does not run such a recovery
pass or claim to have inspected production records; unresolved documents remain
visible until that assessment is performed. It does not derive rates from tax
amounts or select a current rule to fill missing original provenance.
Hydration reads `document_tax_facts` as authoritative and includes a legacy
document only when that document has no new source facts. Legacy rows are
marked:

```
unresolvedReason: "LEGACY_DOCUMENT_TAX_LINES"
```

Their amounts remain in register and summary totals but are excluded from rate
buckets and reported through `unresolved`. Summary limitations also call out
the count. This is deliberate: a guessed split would be worse than a visible
gap. `netTaxPayable` is derived from register totals rather than net buckets, so
unresolved tax stays in the payable even though it has no rate bucket.

## Snapshots

- New snapshots carry `calculationVersion: "SOURCE_FACT_V2"` and their
  `unresolved` evidence.
- Snapshots prepared before this change are never rewritten. They have neither
  field, which is how readers distinguish the old attribution algorithm from
  the new one.
- Snapshot totals are still taken from the same register/summary path, so the
  fix does not change a period's total tax or taxable value.

## Verification

Disposable PostgreSQL 16, fresh database
`finos_correctness_resume_test` on `127.0.0.1:55439`.

Commands:

```text
npm run build:packages
npm run typecheck:packages
npx vitest run            # packages/domain
FINOS_TEST_DATABASE_URL=... npx vitest run   # packages/database
```

Observed:

- `packages/domain/test/gst.test.ts`: 7/7 passed.
  - mixed rates on one HSN: 100 @ 5% + 250 @ 18%, not 350 in both buckets;
  - same-rate and intrastate component bases exact;
  - exempt/empty facts in totals, no bucket;
  - legacy merged fact excluded from buckets, listed unresolved;
  - sales, purchases, credit notes and purchase returns exact;
  - source identities and buckets preserved across a cold reload.
- `packages/database/test/gstTaxFacts.integration.test.ts`: 4/4 passed.
  - hydrated identities equal the in-memory identities;
  - Nov/Dec sales, purchase, credit-note and purchase-return buckets exact;
  - legacy `document_tax_lines` row appears as unresolved, totals include it,
    buckets unchanged;
  - runtime role can select/insert, cannot update/delete, and sees zero rows
    under another tenant GUC.
- Full `packages/database` suite: 55/55 passed, including the existing
  round-trip and durable-delivery suites.

## Limits

- The migration is forward-only for source facts. It does not claim to repair
  legacy evidence that does not exist.
- Filing, portal submission and input-tax eligibility assessment remain out of
  scope, as before.
- Coverage is limited to documents stored in finOS after the migration cutoff.
