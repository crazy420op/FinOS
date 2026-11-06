import type { BusinessId, PartyId } from "../ids.js";
import type { BeneficiaryVersion, Party } from "./types.js";

export interface PartyStore {
  listParties(businessId: BusinessId): Party[];
  getParty(businessId: BusinessId, id: PartyId): Party | undefined;
  insertParty(party: Party): void;
  /** Replace only if current version matches `expectedVersion`. */
  updateParty(party: Party, expectedVersion: number): void;

  listBeneficiaries(businessId: BusinessId, partyId: PartyId): BeneficiaryVersion[];
  getBeneficiary(businessId: BusinessId, id: string): BeneficiaryVersion | undefined;
  insertBeneficiary(beneficiary: BeneficiaryVersion): void;
  updateBeneficiary(beneficiary: BeneficiaryVersion): void;
}
