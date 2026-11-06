import type { BusinessDate, Instant } from "../dates.js";
import type { BusinessId, DocumentId, PartyId } from "../ids.js";
import type { Money } from "../money/index.js";

export type ReceiptStatus = "PENDING" | "CONFIRMED" | "FAILED" | "EXPIRED" | "REVERSED";
export type ReceiptMethod = "UPI" | "BANK_TRANSFER" | "CASH" | "CARD" | "OTHER";

export interface PaymentRequest {
  id: DocumentId;
  businessId: BusinessId;
  invoiceId: DocumentId;
  amount: Money;
  status: "CREATED" | "PENDING" | "SUCCEEDED" | "FAILED" | "EXPIRED";
  providerRequestId?: string;
  createdAt: Instant;
}

export interface Receipt {
  id: DocumentId;
  businessId: BusinessId;
  method: ReceiptMethod;
  amount: Money;
  status: ReceiptStatus;
  businessDate: BusinessDate;
  receivedAt: Instant;
  /** Provider or bank statement provenance. */
  providerAccountId?: string;
  providerPaymentId?: string;
  /** Known owner, if the receipt is clearly attributed to a party. */
  partyId?: PartyId;
  /** Journal that credits the unallocated-receipts liability. */
  journalId?: string;
  reversedByReceiptId?: string;
}

export type AllocationTargetType = "INVOICE" | "ADVANCE";

export interface Allocation {
  id: DocumentId;
  businessId: BusinessId;
  receiptId: DocumentId;
  amount: Money;
  targetType: AllocationTargetType;
  targetId?: DocumentId;
  partyId?: PartyId;
  businessDate: BusinessDate;
  journalId?: string;
  reversedByAllocationId?: string;
}

export interface Refund {
  id: DocumentId;
  businessId: BusinessId;
  amount: Money;
  reason: string;
  businessDate: BusinessDate;
  partyId?: PartyId;
  receiptId?: DocumentId;
  journalId?: string;
}

export interface Settlement {
  id: DocumentId;
  businessId: BusinessId;
  providerAccountId: string;
  /** Provider settlement/UTR reference, unique within a business when set. */
  reference?: string;
  grossAmount: Money;
  feeAmount: Money;
  feeTaxAmount: Money;
  netAmount: Money;
  businessDate: BusinessDate;
  journalId?: string;
}

export interface PayoutProposal {
  id: DocumentId;
  businessId: BusinessId;
  supplierPartyId: PartyId;
  beneficiaryId: string;
  amount: Money;
  status: "PROPOSED" | "APPROVED" | "EXECUTED" | "FAILED" | "UNKNOWN";
}

export interface PayoutAttempt {
  id: DocumentId;
  businessId: BusinessId;
  proposalId: DocumentId;
  providerAttemptId?: string;
  status: "PENDING" | "SUCCEEDED" | "FAILED" | "UNKNOWN";
  createdAt: Instant;
}
