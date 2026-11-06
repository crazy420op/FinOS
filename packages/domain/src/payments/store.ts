import type { BusinessId, DocumentId } from "../ids.js";
import type {
  Allocation,
  PaymentRequest,
  PayoutAttempt,
  PayoutProposal,
  Receipt,
  Refund,
  Settlement,
} from "./types.js";

export interface PaymentStore {
  listPaymentRequests(businessId: BusinessId): PaymentRequest[];
  getPaymentRequest(businessId: BusinessId, id: DocumentId): PaymentRequest | undefined;
  insertPaymentRequest(request: PaymentRequest): void;
  updatePaymentRequest(request: PaymentRequest): void;

  listReceipts(businessId: BusinessId): Receipt[];
  getReceipt(businessId: BusinessId, id: DocumentId): Receipt | undefined;
  findReceiptByProviderPaymentId(
    businessId: BusinessId,
    providerAccountId: string,
    providerPaymentId: string,
  ): Receipt | undefined;
  insertReceipt(receipt: Receipt): void;
  updateReceipt(receipt: Receipt): void;

  listAllocations(businessId: BusinessId): Allocation[];
  getAllocation(businessId: BusinessId, id: DocumentId): Allocation | undefined;
  insertAllocation(allocation: Allocation): void;
  updateAllocation(allocation: Allocation): void;

  listRefunds(businessId: BusinessId): Refund[];
  insertRefund(refund: Refund): void;

  listSettlements(businessId: BusinessId): Settlement[];
  findSettlementByReference(businessId: BusinessId, reference: string): Settlement | undefined;
  insertSettlement(settlement: Settlement): void;

  listPayoutProposals(businessId: BusinessId): PayoutProposal[];
  insertPayoutProposal(proposal: PayoutProposal): void;
  listPayoutAttempts(businessId: BusinessId): PayoutAttempt[];
  insertPayoutAttempt(attempt: PayoutAttempt): void;
}
