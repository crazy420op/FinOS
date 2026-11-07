import type { BusinessDate } from "../dates.js";
import { domainError, validationError } from "../errors.js";
import { newId } from "../ids.js";
import type { PartyStore } from "./store.js";
import type { BankDetails, BeneficiaryVersion, Party } from "./types.js";

export interface CreatePartyInput {
  businessId: string;
  name: string;
  gstin?: string;
  phone?: string;
  email?: string;
  kind: Party["kind"];
  addresses: Party["addresses"];
  terms?: string;
  creditDays?: number;
}

export interface UpdatePartyInput {
  name?: string;
  gstin?: string;
  phone?: string;
  email?: string;
  kind?: Party["kind"];
  addresses?: Party["addresses"];
  terms?: string;
  creditDays?: number;
  active?: boolean;
}

export class PartyService {
  constructor(private readonly store: PartyStore) {}

  create(input: CreatePartyInput, today: BusinessDate): Party {
    if (!input.name.trim()) throw validationError("name", "Name is required");
    if (input.gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(input.gstin)) {
      throw validationError("gstin", "GSTIN must be 15 characters in a valid format");
    }
    if (input.creditDays !== undefined && (!Number.isInteger(input.creditDays) || input.creditDays < 0)) {
      throw validationError("creditDays", "Credit days must be a non-negative whole number");
    }
    const party: Party = {
      id: newId("pty"),
      businessId: input.businessId,
      name: input.name.trim(),
      gstin: input.gstin?.toUpperCase(),
      phone: input.phone?.trim(),
      email: input.email?.trim(),
      kind: input.kind,
      addresses: input.addresses,
      terms: input.terms,
      creditDays: input.creditDays ?? 0,
      active: true,
      version: 1,
      createdAt: today,
      updatedAt: today,
    };
    this.store.insertParty(party);
    return party;
  }

  update(
    businessId: string,
    id: string,
    expectedVersion: number,
    input: UpdatePartyInput,
    today: BusinessDate,
  ): Party {
    const existing = this.store.getParty(businessId, id);
    if (!existing) throw domainError("NOT_FOUND", `Party ${id} not found`);
    if (input.creditDays !== undefined && (!Number.isInteger(input.creditDays) || input.creditDays < 0)) {
      throw validationError("creditDays", "Credit days must be a non-negative whole number");
    }
    const updated: Party = {
      ...existing,
      name: input.name ?? existing.name,
      gstin: input.gstin?.toUpperCase() ?? existing.gstin,
      phone: input.phone ?? existing.phone,
      email: input.email ?? existing.email,
      kind: input.kind ?? existing.kind,
      addresses: input.addresses ?? existing.addresses,
      terms: input.terms ?? existing.terms,
      creditDays: input.creditDays ?? existing.creditDays,
      active: input.active ?? existing.active,
      version: existing.version + 1,
      updatedAt: today,
    };
    this.store.updateParty(updated, expectedVersion);
    return updated;
  }

  /** Approve a beneficiary version. Approved versions are immutable. */
  approveBeneficiary(
    businessId: string,
    beneficiaryId: string,
    actorId: string,
    today: BusinessDate,
  ): BeneficiaryVersion {
    const existing = this.store.getBeneficiary(businessId, beneficiaryId);
    if (!existing) throw domainError("NOT_FOUND", `Beneficiary ${beneficiaryId} not found`);
    if (existing.status === "APPROVED") return existing;
    const approved: BeneficiaryVersion = {
      ...existing,
      status: "APPROVED",
      version: existing.version + 1,
      approvedAt: today,
      approvedBy: actorId,
    };
    this.store.updateBeneficiary(approved);
    return approved;
  }

  addBeneficiary(businessId: string, partyId: string, bankDetails: BankDetails): BeneficiaryVersion {
    const party = this.store.getParty(businessId, partyId);
    if (!party) throw domainError("NOT_FOUND", `Party ${partyId} not found`);
    const beneficiary: BeneficiaryVersion = {
      id: newId("ben"),
      businessId,
      partyId,
      version: 1,
      status: "DRAFT",
      bankDetails,
    };
    this.store.insertBeneficiary(beneficiary);
    return beneficiary;
  }
}
