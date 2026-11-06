import type { BusinessDate } from "../dates.js";
import type { BusinessId } from "../ids.js";
import type { Decimal, Money } from "../money/index.js";

export type OpeningItemType = "RECEIVABLE" | "PAYABLE";

export interface OpeningItem {
  id: string;
  businessId: BusinessId;
  type: OpeningItemType;
  partyId: string;
  reference: string;
  amount: Money;
  dueDate: BusinessDate;
}

export interface OpeningBalanceInput {
  businessId: string;
  /** Balanced opening trial balance: debit and credit lines by account code. */
  trialBalance: Array<{ account: string; debit: Money; credit: Money }>;
  openReceivables: Array<{ partyId: string; reference: string; amount: Money; dueDate: BusinessDate }>;
  openPayables: Array<{ supplierId: string; reference: string; amount: Money; dueDate: BusinessDate }>;
  openingStock: Array<{ itemId: string; locationId: string; quantity: Decimal; value: Money }>;
  cutoffDate: BusinessDate;
}

export interface OpeningItemStore {
  listOpeningItems(businessId: BusinessId): OpeningItem[];
  insertOpeningItem(item: OpeningItem): void;
  /** True when opening balances have already been posted for this business. */
  hasOpeningBalances(businessId: BusinessId): boolean;
  markOpeningBalancesPosted(businessId: BusinessId): void;
}
