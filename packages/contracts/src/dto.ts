import type { BusinessDateDto, DecimalDto, MoneyDto } from "./common.js";

export type SupplyTypeDto = "INTRASTATE" | "INTERSTATE";

export interface PartyDto {
  id: string;
  name: string;
  gstin?: string;
  kind: "CUSTOMER" | "SUPPLIER" | "BOTH";
  addresses: Array<{
    line1: string;
    line2?: string;
    city: string;
    stateCode: string;
    pincode: string;
  }>;
  active: boolean;
  version: number;
}

export interface CreatePartyRequest {
  name: string;
  gstin?: string;
  kind: PartyDto["kind"];
  addresses: PartyDto["addresses"];
  terms?: string;
}

export interface ItemDto {
  id: string;
  sku: string;
  name: string;
  hsn: string;
  baseUnit: string;
  taxCategoryId: string;
  active: boolean;
  version: number;
}

export interface CreateItemRequest {
  sku: string;
  name: string;
  hsn: string;
  baseUnit: string;
  taxCategoryId: string;
}

export interface InvoiceLineDto {
  id: string;
  itemId?: string;
  taxCategoryId?: string;
  description: string;
  hsn: string;
  quantity: DecimalDto;
  unit: string;
  unitPrice: DecimalDto;
  discountRate: DecimalDto;
  taxableValue: MoneyDto;
  taxAmount: MoneyDto;
  lineTotal: MoneyDto;
  cogs?: MoneyDto;
}

export interface InvoiceDto {
  id: string;
  number: string;
  status: "DRAFT" | "VALIDATED" | "POSTED" | "CANCELLED";
  version: number;
  buyerPartyId: string;
  placeOfSupply: string;
  supplyType: SupplyTypeDto;
  invoiceDate: BusinessDateDto;
  dueDate?: BusinessDateDto;
  lines: InvoiceLineDto[];
  totals: { taxable: MoneyDto; tax: MoneyDto; total: MoneyDto };
  outstanding?: MoneyDto;
  journalIds: string[];
  createdAt: string;
  postedAt?: string;
  cancellationReason?: string;
  buyer?: PartyDto;
}

export interface CreateInvoiceRequest {
  buyerPartyId: string;
  invoiceDate: BusinessDateDto;
  dueDate?: BusinessDateDto;
  placeOfSupply: string;
  supplyType: SupplyTypeDto;
  lines: Array<{
    id: string;
    itemId?: string;
    taxCategoryId?: string;
    description: string;
    hsn: string;
    quantity: DecimalDto;
    unit: string;
    unitPrice: DecimalDto;
    discountRate?: DecimalDto;
  }>;
}

export interface PostBillRequest {
  supplierPartyId: string;
  supplierRef?: string;
  billDate: BusinessDateDto;
  dueDate?: BusinessDateDto;
  lines: Array<{
    id: string;
    itemId?: string;
    taxCategoryId?: string;
    description: string;
    hsn: string;
    quantity: DecimalDto;
    unitPrice: DecimalDto;
    discountRate?: DecimalDto;
  }>;
}

export interface BillLineDto {
  id: string;
  itemId?: string;
  taxCategoryId?: string;
  description: string;
  hsn: string;
  quantity: DecimalDto;
  unitPrice: DecimalDto;
  discountRate: DecimalDto;
  taxableValue: MoneyDto;
  taxAmount: MoneyDto;
  lineTotal: MoneyDto;
}

export interface BillDto {
  id: string;
  number: string;
  status: string;
  supplierPartyId: string;
  supplierRef?: string;
  billDate: BusinessDateDto;
  dueDate?: BusinessDateDto;
  supplyType: SupplyTypeDto;
  lines: BillLineDto[];
  totals: { taxable: MoneyDto; tax: MoneyDto; total: MoneyDto };
  outstanding?: MoneyDto;
  createdAt: string;
  postedAt?: string;
}

export interface RecordReceiptRequest {
  method: "UPI" | "BANK_TRANSFER" | "CASH" | "CARD" | "OTHER";
  amount: MoneyDto;
  businessDate: BusinessDateDto;
  partyId?: string;
  providerAccountId?: string;
  providerPaymentId?: string;
  clearingAccount?: string;
}

export interface ReceiptDto {
  id: string;
  method: string;
  amount: MoneyDto;
  unallocated?: MoneyDto;
  status: string;
  businessDate: BusinessDateDto;
  receivedAt: string;
  partyId?: string;
  providerAccountId?: string;
  providerPaymentId?: string;
}

export interface AllocationRequest {
  receiptId: string;
  businessDate: BusinessDateDto;
  items: Array<{
    amount: MoneyDto;
    targetType: "INVOICE" | "ADVANCE";
    targetId?: string;
    partyId?: string;
  }>;
}

export interface AllocationDto {
  id: string;
  receiptId: string;
  amount: MoneyDto;
  targetType: "INVOICE" | "ADVANCE";
  targetId?: string;
  partyId?: string;
  businessDate: BusinessDateDto;
  reversedByAllocationId?: string;
}

export interface CreditNoteDto {
  id: string;
  number: string;
  status: string;
  invoiceId: string;
  buyerPartyId: string;
  businessDate: BusinessDateDto;
  reason: string;
  lines: Array<{
    id: string;
    invoiceLineId: string;
    itemId?: string;
    description: string;
    hsn: string;
    quantity: DecimalDto;
    unit: string;
    unitPrice: DecimalDto;
    taxableValue: MoneyDto;
    taxAmount: MoneyDto;
    lineTotal: MoneyDto;
  }>;
  totals: { taxable: MoneyDto; tax: MoneyDto; total: MoneyDto };
  createdAt: string;
  postedAt?: string;
  createdBy: string;
}

export interface RecordCreditNoteRequest {
  invoiceId: string;
  businessDate: BusinessDateDto;
  reason: string;
  lines: Array<{
    invoiceLineId: string;
    quantity: DecimalDto;
  }>;
}

export interface BillPaymentRequest {
  amount: MoneyDto;
  businessDate: BusinessDateDto;
  reference?: string;
}

export interface BillPaymentDto {
  id: string;
  billId: string;
  supplierPartyId: string;
  amount: MoneyDto;
  businessDate: BusinessDateDto;
  method: string;
  bankAccountCode: string;
  reference?: string;
  createdAt: string;
}

export interface PurchaseReturnDto {
  id: string;
  number: string;
  billId: string;
  supplierPartyId: string;
  reason: string;
  businessDate: BusinessDateDto;
  lines: Array<{
    billLineId: string;
    itemId?: string;
    description: string;
    quantity: DecimalDto;
    taxableValue: MoneyDto;
    inventoryValue: MoneyDto;
    taxAmount: MoneyDto;
    total: MoneyDto;
  }>;
  taxableValue: MoneyDto;
  inventoryValue: MoneyDto;
  taxAmount: MoneyDto;
  total: MoneyDto;
  postedAt?: string;
}

export interface RecordPurchaseReturnRequest {
  businessDate: BusinessDateDto;
  reason: string;
  lines: Array<{
    billLineId: string;
    quantity: DecimalDto;
  }>;
}

export interface SettlementDto {
  id: string;
  providerAccountId: string;
  reference?: string;
  grossAmount: MoneyDto;
  feeAmount: MoneyDto;
  feeTaxAmount: MoneyDto;
  netAmount: MoneyDto;
  businessDate: BusinessDateDto;
}

export interface RecordSettlementRequest {
  providerAccountId: string;
  grossAmount: MoneyDto;
  feeAmount: MoneyDto;
  feeTaxAmount: MoneyDto;
  businessDate: BusinessDateDto;
  bankAccount: string;
  reference?: string;
}

export interface TrialBalanceDto {
  accounts: Array<{
    code: string;
    name: string;
    type: string;
    control?: string;
    debit: MoneyDto;
    credit: MoneyDto;
    balance: MoneyDto;
  }>;
  totalDebit: MoneyDto;
  totalCredit: MoneyDto;
  balanced: boolean;
}

export interface IncomeStatementDto {
  from: BusinessDateDto;
  to: BusinessDateDto;
  income: Array<{
    account: { code: string; name: string; type: string; control?: string };
    debitTotal: MoneyDto;
    creditTotal: MoneyDto;
    balance: MoneyDto;
  }>;
  expenses: Array<{
    account: { code: string; name: string; type: string; control?: string };
    debitTotal: MoneyDto;
    creditTotal: MoneyDto;
    balance: MoneyDto;
  }>;
  totalIncome: MoneyDto;
  totalExpenses: MoneyDto;
  netProfit: MoneyDto;
}

export interface BalanceSheetDto {
  asOf: BusinessDateDto;
  assets: Array<{
    account: { code: string; name: string; type: string; control?: string };
    debitTotal: MoneyDto;
    creditTotal: MoneyDto;
    balance: MoneyDto;
  }>;
  liabilities: Array<{
    account: { code: string; name: string; type: string; control?: string };
    debitTotal: MoneyDto;
    creditTotal: MoneyDto;
    balance: MoneyDto;
  }>;
  equity: Array<{
    account: { code: string; name: string; type: string; control?: string };
    debitTotal: MoneyDto;
    creditTotal: MoneyDto;
    balance: MoneyDto;
  }>;
  totalAssets: MoneyDto;
  totalLiabilities: MoneyDto;
  totalEquity: MoneyDto;
  currentEarnings: MoneyDto;
  totalLiabilitiesAndEquity: MoneyDto;
  balanced: boolean;
}

export interface PartyAgingDto {
  partyId: string;
  partyName: string;
  total: MoneyDto;
  buckets: Array<{ label: string; amount: MoneyDto }>;
}

export interface PartyStatementDto {
  date: BusinessDateDto;
  description: string;
  kind: string;
  accountCode: string;
  debit: MoneyDto;
  credit: MoneyDto;
  balance: MoneyDto;
}

export interface StockReportDto {
  itemId: string;
  itemName: string;
  locationId: string;
  quantity: DecimalDto;
  averageCost: MoneyDto;
  value: MoneyDto;
}

export interface GeneralLedgerDto {
  date: BusinessDateDto;
  journalId: string;
  sourceKind: string;
  description: string;
  debit: MoneyDto;
  credit: MoneyDto;
  balance: MoneyDto;
}

export interface CashBankBookDto {
  date: BusinessDateDto;
  accountCode: string;
  accountName: string;
  description: string;
  debit: MoneyDto;
  credit: MoneyDto;
  balance: MoneyDto;
}

export interface ReconciliationExceptionDto {
  kind: string;
  severity: string;
  message: string;
  referenceId?: string;
  date: BusinessDateDto;
  amount: MoneyDto;
}

export interface BankAccountDto {
  id: string;
  name: string;
  ledgerAccountCode: string;
  accountNumberMasked: string;
  ifsc: string;
  active: boolean;
}

export interface StatementImportDto {
  id: string;
  bankAccountId: string;
  parserVersion: string;
  contentHash: string;
  importedAt: string;
  rowCount: number;
  duplicate: boolean;
}

export interface StatementRowDto {
  id: string;
  importId: string;
  bankAccountId: string;
  seq: number;
  valueDate: BusinessDateDto;
  reference: string;
  amount: MoneyDto;
  balance?: MoneyDto;
  status: string;
  matchedTargetType?: string;
  matchedTargetId?: string;
  matchedAt?: string;
  excludeReason?: string;
}

export interface MatchSuggestionDto {
  rowId: string;
  targetType: string;
  targetId: string;
  targetDate: BusinessDateDto;
  targetAmount: MoneyDto;
  confidence: number;
  reason: string;
}

export interface ReconciliationSummaryDto {
  bankAccountId: string;
  statementRows: number;
  matched: number;
  unmatched: number;
  excluded: number;
  bookMovement: MoneyDto;
  statementMovement: MoneyDto;
  difference: MoneyDto;
  unmatchedRows: StatementRowDto[];
}

export interface GstUnresolvedFactDto {
  documentType: string;
  documentId: string;
  hsn: string;
  reason: string;
  taxableValue: MoneyDto;
  taxAmount: MoneyDto;
}

export interface GstRegisterDto {
  from: BusinessDateDto;
  to: BusinessDateDto;
  rows: Array<{
    documentType: string;
    documentId: string;
    documentNumber: string;
    documentDate: BusinessDateDto;
    partyId: string;
    partyName: string;
    partyGstin?: string;
    supplyType: SupplyTypeDto;
    placeOfSupply: string;
    hsn: string;
    taxableValue: MoneyDto;
    taxLines: Array<{
      component: string;
      rate: DecimalDto;
      amount: MoneyDto;
    }>;
    taxAmount: MoneyDto;
    documentTotal: MoneyDto;
  }>;
  taxableValue: MoneyDto;
  taxAmount: MoneyDto;
  buckets: Array<{
    component: string;
    rate: DecimalDto;
    taxableValue: MoneyDto;
    taxAmount: MoneyDto;
    documentCount: number;
  }>;
  unresolved: GstUnresolvedFactDto[];
}

export interface GstSummaryDto {
  from: BusinessDateDto;
  to: BusinessDateDto;
  generatedAt: string;
  outwardTaxableValue: MoneyDto;
  outwardTax: MoneyDto;
  inputTaxableValue: MoneyDto;
  inputTax: MoneyDto;
  netTaxPayable: MoneyDto;
  outwardBuckets: Array<{
    component: string;
    rate: DecimalDto;
    taxableValue: MoneyDto;
    taxAmount: MoneyDto;
    documentCount: number;
  }>;
  inputBuckets: Array<{
    component: string;
    rate: DecimalDto;
    taxableValue: MoneyDto;
    taxAmount: MoneyDto;
    documentCount: number;
  }>;
  netBuckets: Array<{
    component: string;
    rate: DecimalDto;
    taxableValue: MoneyDto;
    taxAmount: MoneyDto;
    documentCount: number;
  }>;
  reconciliation: {
    outputTaxWorkpaper: MoneyDto;
    outputTaxLedger: MoneyDto;
    outputVariance: MoneyDto;
    inputTaxWorkpaper: MoneyDto;
    inputTaxLedger: MoneyDto;
    inputVariance: MoneyDto;
    balanced: boolean;
  };
  unresolved: GstUnresolvedFactDto[];
  limitations: string[];
}

export interface GstSnapshotDto {
  id: string;
  kind: "GSTR1" | "GSTR3B";
  periodKey: string;
  from: BusinessDateDto;
  to: BusinessDateDto;
  status: "PREPARED" | "REVIEWED";
  generatedAt: string;
  generatedBy?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  taxableValue: MoneyDto;
  taxAmount: MoneyDto;
  netTaxPayable: MoneyDto;
  buckets: Array<{
    component: string;
    rate: DecimalDto;
    taxableValue: MoneyDto;
    taxAmount: MoneyDto;
    documentCount: number;
  }>;
  documentIds: string[];
  unresolved?: GstUnresolvedFactDto[];
  calculationVersion?: "SOURCE_FACT_V2";
}

export interface GstSnapshotRequest {
  periodKey: string;
  kind: "GSTR1" | "GSTR3B";
}

export interface GstSnapshotReviewRequest {
  status: "REVIEWED";
  reviewedBy: string;
}

export interface TaxCategoryDto {
  id: string;
  name: string;
}

export interface TaxRuleDto {
  id: string;
  taxCategoryId: string;
  supplyType: SupplyTypeDto;
  effectiveFrom: BusinessDateDto;
  effectiveTo?: BusinessDateDto;
  components: Array<{
    code: string;
    rate: DecimalDto;
    inputEligible: boolean;
  }>;
  sourceNote?: string;
}

export interface TaxRuleRequest {
  taxCategoryId: string;
  supplyType: SupplyTypeDto;
  effectiveFrom: BusinessDateDto;
  components: Array<{
    code: string;
    rate: DecimalDto;
    inputEligible: boolean;
  }>;
  sourceNote?: string;
}

export interface OpeningBalancePreviewDto {
  trialBalance: TrialBalanceDto;
  partyBalances: Array<{
    partyId: string;
    partyName: string;
    kind: "CUSTOMER" | "SUPPLIER" | "BOTH";
    balance: MoneyDto;
  }>;
  stockBalances: Array<{
    itemId: string;
    itemName: string;
    locationId: string;
    quantity: DecimalDto;
    value: MoneyDto;
  }>;
  balanced: boolean;
  warnings: string[];
}

export interface CommitOpeningBalancesRequest {
  businessDate: BusinessDateDto;
  actor: string;
}

export interface PeriodDto {
  periodKey: string;
  financialYear: string;
  status: "OPEN" | "CLOSED";
  closedAt?: string;
  closedBy?: string;
  closeReason?: string;
}

export interface ClosePeriodRequest {
  reason: string;
}

export interface AuditEventDto {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
  actorId?: string;
  reason?: string;
  occurredAt: string;
  before?: unknown;
  after?: unknown;
}

export interface BankMatchRequest {
  rowId: string;
  targetType: "SETTLEMENT" | "BILL_PAYMENT" | "RECEIPT" | "JOURNAL";
  targetId: string;
}

export interface BankUnmatchRequest {
  rowId: string;
}

export interface BankExcludeRequest {
  rowId: string;
  reason: string;
}
