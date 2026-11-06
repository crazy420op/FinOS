import type { BusinessId, DocumentId } from "../ids.js";
import type {
  Bill,
  BillPayment,
  PurchaseOrder,
  PurchaseReturn,
  SupplierAdjustment,
} from "./types.js";

export interface PurchasingStore {
  listPurchaseOrders(businessId: BusinessId): PurchaseOrder[];
  getPurchaseOrder(businessId: BusinessId, id: DocumentId): PurchaseOrder | undefined;
  insertPurchaseOrder(order: PurchaseOrder): void;
  updatePurchaseOrder(order: PurchaseOrder, expectedVersion: number): void;

  listBills(businessId: BusinessId): Bill[];
  getBill(businessId: BusinessId, id: DocumentId): Bill | undefined;
  insertBill(bill: Bill): void;
  insertBillReplacingDraft(bill: Bill): void;

  listSupplierAdjustments(businessId: BusinessId): SupplierAdjustment[];
  getSupplierAdjustment(businessId: BusinessId, id: DocumentId): SupplierAdjustment | undefined;
  insertSupplierAdjustment(adjustment: SupplierAdjustment): void;

  listBillPayments(businessId: BusinessId): BillPayment[];
  getBillPayment(businessId: BusinessId, id: DocumentId): BillPayment | undefined;
  findBillPaymentByReference(businessId: BusinessId, reference: string): BillPayment | undefined;
  insertBillPayment(payment: BillPayment): void;

  listPurchaseReturns(businessId: BusinessId): PurchaseReturn[];
  getPurchaseReturn(businessId: BusinessId, id: DocumentId): PurchaseReturn | undefined;
  insertPurchaseReturn(returned: PurchaseReturn): void;
}
