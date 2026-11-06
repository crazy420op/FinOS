import type { Account, AccountType } from "./types.js";
import type { BusinessId } from "../ids.js";

export const STANDARD_ACCOUNT_CODES = {
  CASH: "1000",
  BANK_PREFIX: "1100",
  PROVIDER_CLEARING: "1200",
  RECEIVABLES: "1300",
  INVENTORY: "1400",
  INPUT_GST: "1500",
  PAYABLES: "2000",
  UNALLOCATED_RECEIPTS: "2100",
  CUSTOMER_ADVANCES: "2200",
  OUTPUT_GST: "2300",
  OPENING_EQUITY: "3000",
  SALES: "4000",
  COGS: "5000",
  EXPENSES: "5100",
  ROUNDING: "5900",
} as const;

interface AccountSpec {
  code: string;
  name: string;
  type: AccountType;
  control: Account["control"];
  normalSide: "DEBIT" | "CREDIT";
}

const SPECS: AccountSpec[] = [
  { code: STANDARD_ACCOUNT_CODES.CASH, name: "Cash in Hand", type: "ASSET", control: "CASH", normalSide: "DEBIT" },
  { code: STANDARD_ACCOUNT_CODES.PROVIDER_CLEARING, name: "Provider Clearing", type: "ASSET", control: "PROVIDER_CLEARING", normalSide: "DEBIT" },
  { code: STANDARD_ACCOUNT_CODES.RECEIVABLES, name: "Accounts Receivable", type: "ASSET", control: "RECEIVABLES", normalSide: "DEBIT" },
  { code: STANDARD_ACCOUNT_CODES.INVENTORY, name: "Inventory", type: "ASSET", control: "INVENTORY", normalSide: "DEBIT" },
  { code: STANDARD_ACCOUNT_CODES.INPUT_GST, name: "Input GST", type: "ASSET", control: "INPUT_GST", normalSide: "DEBIT" },
  { code: STANDARD_ACCOUNT_CODES.PAYABLES, name: "Accounts Payable", type: "LIABILITY", control: "PAYABLES", normalSide: "CREDIT" },
  { code: STANDARD_ACCOUNT_CODES.UNALLOCATED_RECEIPTS, name: "Unallocated Receipts", type: "LIABILITY", control: "UNALLOCATED_RECEIPTS", normalSide: "CREDIT" },
  { code: STANDARD_ACCOUNT_CODES.CUSTOMER_ADVANCES, name: "Customer Advances", type: "LIABILITY", control: "CUSTOMER_ADVANCES", normalSide: "CREDIT" },
  { code: STANDARD_ACCOUNT_CODES.OUTPUT_GST, name: "Output GST", type: "LIABILITY", control: "OUTPUT_GST", normalSide: "CREDIT" },
  { code: STANDARD_ACCOUNT_CODES.OPENING_EQUITY, name: "Opening Equity", type: "EQUITY", control: "OPENING_EQUITY", normalSide: "CREDIT" },
  { code: STANDARD_ACCOUNT_CODES.SALES, name: "Sales", type: "INCOME", control: "SALES", normalSide: "CREDIT" },
  { code: STANDARD_ACCOUNT_CODES.COGS, name: "Cost of Goods Sold", type: "EXPENSE", control: "COGS", normalSide: "DEBIT" },
  { code: STANDARD_ACCOUNT_CODES.EXPENSES, name: "Expenses", type: "EXPENSE", control: "EXPENSES", normalSide: "DEBIT" },
  { code: STANDARD_ACCOUNT_CODES.ROUNDING, name: "Rounding", type: "EXPENSE", control: "ROUNDING", normalSide: "DEBIT" },
];

export function standardChart(businessId: BusinessId): Account[] {
  return SPECS.map((spec) => ({
    businessId,
    code: spec.code,
    name: spec.name,
    type: spec.type,
    control: spec.control,
    normalSide: spec.normalSide,
    active: true,
  }));
}

export function bankAccount(
  businessId: BusinessId,
  bankAccountId: string,
  name: string,
  code: string = `${STANDARD_ACCOUNT_CODES.BANK_PREFIX}-${bankAccountId}`,
): Account {
  return {
    businessId,
    code,
    name: name || `Bank Account ${bankAccountId}`,
    type: "ASSET",
    control: "BANK",
    normalSide: "DEBIT",
    active: true,
    meta: { bankAccountId },
  };
}
