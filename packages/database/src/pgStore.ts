import type pg from "pg";
import { Money } from "@finos/domain";
import type {
  Account,
  AccountingPeriod,
  Journal,
  JournalLine,
  JournalSource,
} from "@finos/domain";
import { Db } from "./pool.js";

/**
 * PostgreSQL repository for the ledger. Uses the runtime role finos_app, which
 * has no BYPASSRLS and no UPDATE/DELETE on journals. Tenant context is set
 * transaction-locally from the first businessId seen in the transaction.
 *
 * The domain engine in @finos/domain is a synchronous, database-agnostic core
 * (exercised against the in-memory adapter in tests). This repository maps its
 * records to the finos.* schema; the application layer runs the synchronous
 * domain commands and persists the resulting records through this async
 * repository inside one transaction. Exercise against a live Postgres via
 * `docker compose up -d`.
 */
export class PgLedgerRepository {
  private client: pg.PoolClient | undefined;
  private txBusinessId: string | undefined;

  constructor(private readonly db: Db) {}

  // ---- transactions -------------------------------------------------------
  async begin(): Promise<void> {
    if (this.client) throw new Error("Transaction already active");
    const client = await this.db.pool.connect();
    await client.query("BEGIN");
    this.client = client;
    this.txBusinessId = undefined;
  }

  async commit(): Promise<void> {
    if (!this.client) throw new Error("No active transaction");
    try {
      await this.client.query("COMMIT");
    } finally {
      this.client.release();
      this.client = undefined;
      this.txBusinessId = undefined;
    }
  }

  async rollback(): Promise<void> {
    if (!this.client) throw new Error("No active transaction");
    try {
      await this.client.query("ROLLBACK");
    } finally {
      this.client.release();
      this.client = undefined;
      this.txBusinessId = undefined;
    }
  }

  private async q(text: string, params: unknown[] = []): Promise<pg.QueryResult> {
    if (!this.client) throw new Error("Tenant query attempted without a transaction");
    return this.client.query(text, params);
  }

  private async setTenant(businessId: string): Promise<void> {
    if (this.client && this.txBusinessId && this.txBusinessId !== businessId) {
      throw new Error("Cannot mix businesses in one transaction");
    }
    if (this.client && !this.txBusinessId) {
      await this.client.query("SELECT set_config('finos.business_id', $1, true)", [businessId]);
      this.txBusinessId = businessId;
    }
  }

  private async withTenant<T>(businessId: string, fn: () => Promise<T>): Promise<T> {
    if (this.client) {
      await this.setTenant(businessId);
      return fn();
    }
    return this.db.withBusiness(businessId, async (client) => {
      this.client = client;
      this.txBusinessId = businessId;
      try {
        return await fn();
      } finally {
        this.client = undefined;
        this.txBusinessId = undefined;
      }
    });
  }

  // ---- accounts -----------------------------------------------------------
  async listAccounts(businessId: string): Promise<Account[]> {
    return this.withTenant(businessId, async () => {
      const res = await this.q(
      `SELECT code, name, type, control_flag, normal_side, active, meta FROM finos.accounts WHERE business_id = $1`,
      [businessId],
      );
      return res.rows.map((r) => ({
      businessId,
      code: r.code,
      name: r.name,
      type: r.type,
      control: r.control_flag ?? null,
      normalSide: r.normal_side,
      active: r.active,
      meta: r.meta ?? undefined,
      }));
    });
  }

  async getAccount(businessId: string, code: string): Promise<Account | undefined> {
    const accounts = await this.listAccounts(businessId);
    return accounts.find((a) => a.code === code);
  }

  // ---- periods ------------------------------------------------------------
  async getPeriod(businessId: string, periodKey: string): Promise<AccountingPeriod | undefined> {
    return this.withTenant(businessId, async () => {
      const res = await this.q(
      `SELECT * FROM finos.accounting_periods WHERE business_id = $1 AND period_key = $2`,
      [businessId, periodKey],
      );
      if (!res.rows[0]) return undefined;
      const r = res.rows[0];
      return {
      businessId,
      periodKey: r.period_key,
      financialYear: r.financial_year,
      status: r.status,
      closedAt: r.closed_at ?? undefined,
      closedBy: r.closed_by ?? undefined,
      closeReason: r.close_reason ?? undefined,
      };
    });
  }

  async upsertPeriod(period: AccountingPeriod): Promise<void> {
    await this.withTenant(period.businessId, async () => {
      await this.q(
      `INSERT INTO finos.accounting_periods (business_id, period_key, financial_year, status, closed_at, closed_by, close_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (business_id, period_key) DO UPDATE SET status = EXCLUDED.status, closed_at = EXCLUDED.closed_at, closed_by = EXCLUDED.closed_by, close_reason = EXCLUDED.close_reason`,
      [period.businessId, period.periodKey, period.financialYear, period.status, period.closedAt ?? null, period.closedBy ?? null, period.closeReason ?? null],
      );
    });
  }

  async isPeriodClosed(businessId: string, periodKey: string): Promise<boolean> {
    const period = await this.getPeriod(businessId, periodKey);
    return period?.status === "CLOSED";
  }

  // ---- journals -----------------------------------------------------------
  async getJournal(businessId: string, id: string): Promise<Journal | undefined> {
    return this.withTenant(businessId, async () => {
      const res = await this.q(`SELECT * FROM finos.journals WHERE business_id = $1 AND id = $2`, [businessId, id]);
      if (!res.rows[0]) return undefined;
      const r = res.rows[0];
      const lines = await this.journalLines(businessId, id);
      return {
      id: r.id,
      businessId,
      source: { kind: r.source_kind, id: r.source_id, action: r.source_action },
      effectiveDate: toIsoDate(r.effective_date),
      periodKey: r.period_key,
      reversalOf: r.reversal_of ?? undefined,
      description: r.description,
      lines,
      createdAt: r.created_at.toISOString(),
      createdBy: r.created_by ?? undefined,
      };
    });
  }

  async listJournals(businessId: string): Promise<Journal[]> {
    return this.withTenant(businessId, async () => {
      const res = await this.q(`SELECT id FROM finos.journals WHERE business_id = $1 ORDER BY created_at`, [businessId]);
      const out: Journal[] = [];
      for (const row of res.rows) {
        const j = await this.getJournal(businessId, row.id);
        if (j) out.push(j);
      }
      return out;
    });
  }

  async listJournalLines(businessId: string): Promise<Array<Journal["lines"][number] & { journalId: string; effectiveDate: string; periodKey: string }>> {
    return this.withTenant(businessId, async () => {
      const res = await this.q(
      `SELECT l.*, j.effective_date, j.period_key FROM finos.journal_lines l
       JOIN finos.journals j ON j.business_id = l.business_id AND j.id = l.journal_id
       WHERE l.business_id = $1 ORDER BY l.journal_id, l.seq`,
      [businessId],
      );
      return res.rows.map((r) => ({
      journalId: r.journal_id,
      account: r.account,
      debit: Money.fromPaise(BigInt(r.debit_paise)),
      credit: Money.fromPaise(BigInt(r.credit_paise)),
      partyId: r.party_id ?? undefined,
      description: r.description ?? undefined,
      effectiveDate: toIsoDate(r.effective_date),
      periodKey: r.period_key,
      }));
    });
  }

  async hasPostedSource(businessId: string, source: JournalSource): Promise<boolean> {
    return this.withTenant(businessId, async () => {
      const res = await this.q(
      `SELECT 1 FROM finos.journals WHERE business_id = $1 AND source_kind = $2 AND source_id = $3 AND source_action = $4`,
      [businessId, source.kind, source.id, source.action],
      );
      return (res.rowCount ?? 0) > 0;
    });
  }

  async insertJournal(journal: Journal): Promise<void> {
    await this.withTenant(journal.businessId, async () => {
      await this.q(
      `INSERT INTO finos.journals (id, business_id, source_kind, source_id, source_action, effective_date, period_key, reversal_of, description, created_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        journal.id,
        journal.businessId,
        journal.source.kind,
        journal.source.id,
        journal.source.action,
        journal.effectiveDate,
        journal.periodKey,
        journal.reversalOf ?? null,
        journal.description,
        journal.createdAt,
        journal.createdBy ?? null,
      ],
      );
      for (let i = 0; i < journal.lines.length; i++) {
        const line = journal.lines[i]!;
        await this.q(
        `INSERT INTO finos.journal_lines (business_id, journal_id, seq, account, debit_paise, credit_paise, party_id, description)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [journal.businessId, journal.id, i, line.account, line.debit.paise, line.credit.paise, line.partyId ?? null, line.description ?? null],
        );
      }
    });
  }

  private async journalLines(businessId: string, journalId: string): Promise<JournalLine[]> {
    const res = await this.q(
      `SELECT * FROM finos.journal_lines WHERE business_id = $1 AND journal_id = $2 ORDER BY seq`,
      [businessId, journalId],
    );
    return res.rows.map((r) => ({
      account: r.account,
      debit: Money.fromPaise(BigInt(r.debit_paise)),
      credit: Money.fromPaise(BigInt(r.credit_paise)),
      partyId: r.party_id ?? undefined,
      description: r.description ?? undefined,
    }));
  }
}

function toIsoDate(value: Date | string): string {
  if (typeof value === "string") {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
    if (match) return match[1]!;
  }
  const d = value instanceof Date ? value : new Date(value);
  // pg parses a `date` column as local midnight, so read local components.
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
