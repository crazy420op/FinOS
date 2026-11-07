import type { BusinessDate } from "../dates.js";
import type { BusinessId, PartyId } from "../ids.js";

export type PartyKind = "CUSTOMER" | "SUPPLIER" | "BOTH";

export interface PartyAddress {
  line1: string;
  line2?: string;
  city: string;
  stateCode: string; // GST state code, e.g. "27" for Maharashtra
  pincode: string;
}

export interface Party {
  id: PartyId;
  businessId: BusinessId;
  name: string;
  gstin?: string;
  phone?: string;
  email?: string;
  kind: PartyKind;
  addresses: PartyAddress[];
  /** Credit terms description (e.g. "net 30"); not a computation rule in R1. */
  terms?: string;
  /** Default credit period in days used when an invoice has no explicit due date. */
  creditDays: number;
  active: boolean;
  /** Optimistic concurrency version. */
  version: number;
  createdAt: BusinessDate;
  updatedAt: BusinessDate;
}

export interface BankDetails {
  accountNumberMasked: string;
  ifsc: string;
  accountHolderName: string;
  bankName?: string;
}

export interface BeneficiaryVersion {
  id: string;
  businessId: BusinessId;
  partyId: PartyId;
  version: number;
  status: "DRAFT" | "APPROVED" | "REVOKED";
  bankDetails: BankDetails;
  /** Approved versions are immutable. */
  approvedAt?: BusinessDate;
  approvedBy?: string;
}

export interface PartyBalance {
  partyId: PartyId;
  businessId: BusinessId;
  /** Positive = the business is owed (receivable); negative = owed to supplier. */
  outstandingPaise: bigint;
}
