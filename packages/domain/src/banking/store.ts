import type { BusinessId } from "../ids.js";
import type { BankAccount, StatementImport, StatementRow } from "./types.js";

export interface BankingStore {
  listBankAccounts(businessId: BusinessId): BankAccount[];
  getBankAccount(businessId: BusinessId, id: string): BankAccount | undefined;
  insertBankAccount(account: BankAccount): void;
  updateBankAccount(account: BankAccount): void;

  listStatementImports(businessId: BusinessId): StatementImport[];
  findStatementImportByHash(businessId: BusinessId, contentHash: string): StatementImport | undefined;
  getStatementImport(businessId: BusinessId, id: string): StatementImport | undefined;
  insertStatementImport(batch: StatementImport): void;

  listStatementRows(businessId: BusinessId, importId?: string): StatementRow[];
  getStatementRow(businessId: BusinessId, id: string): StatementRow | undefined;
  insertStatementRow(row: StatementRow): void;
  updateStatementRow(row: StatementRow): void;
}
