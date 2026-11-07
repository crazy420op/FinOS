import { MemoryStore } from "../src/store/memoryStore.js";
import { standardChart, bankAccount } from "../src/ledger/chart.js";
import { LedgerService, systemClock } from "../src/ledger/ledgerService.js";
import { TaxService } from "../src/tax/taxService.js";
import { InventoryService } from "../src/inventory/inventoryService.js";
import { CatalogueService } from "../src/catalogue/catalogueService.js";
import { PartyService } from "../src/parties/partyService.js";
import { SalesService } from "../src/sales/salesService.js";
import { PurchasingService } from "../src/purchasing/purchasingService.js";
import { PaymentsService } from "../src/payments/paymentsService.js";
import { MigrationService } from "../src/imports/migrationService.js";
import { ReportService } from "../src/reporting/reportService.js";
import { GstService } from "../src/tax/gstService.js";
import { BankReconciliationService } from "../src/banking/bankService.js";
import { Decimal, Money } from "../src/money/index.js";

export const BIZ = "biz-1";
export const SELLER_STATE = "27"; // Maharashtra

export interface Finos {
  store: MemoryStore;
  ledger: LedgerService;
  tax: TaxService;
  inventory: InventoryService;
  catalogue: CatalogueService;
  parties: PartyService;
  sales: SalesService;
  purchasing: PurchasingService;
  payments: PaymentsService;
  migration: MigrationService;
  reports: ReportService;
  gst: GstService;
  banking: BankReconciliationService;
  taxCategoryId: string;
  locationId: string;
  bankAccountCode: string;
  bankAccountId: string;
}

/**
 * Build a wired domain working set. `options.sellerState` mirrors what the app
 * layer passes from the business profile (`finos.businesses.state_code`); when
 * omitted the services fall back to the domain's Maharashtra ("27") default —
 * the path standalone scripts and the worker demo take.
 */
export function makeFinos(options: { sellerState?: string } = {}): Finos {
  const store = new MemoryStore();
  const bank = bankAccount(BIZ, "b1", "HDFC Current Account");
  store.seedAccounts([...standardChart(BIZ), bank]);
  const ledger = new LedgerService({ store, audit: store, outbox: store, clock: systemClock });
  const tax = new TaxService(store);
  const inventory = new InventoryService(store);
  const catalogue = new CatalogueService(store);
  const parties = new PartyService(store);
  const sales = new SalesService({ store, ledger, tax, inventory, clock: systemClock, sellerState: options.sellerState });
  const purchasing = new PurchasingService({ store, ledger, tax, inventory, clock: systemClock, sellerState: options.sellerState });
  const payments = new PaymentsService({ store, ledger, clock: systemClock });
  const migration = new MigrationService({ store, ledger, inventory, clock: systemClock });
  const reports = new ReportService({ store });
  const gst = new GstService({ store, clock: systemClock });
  const banking = new BankReconciliationService({ store, ledger: store, clock: systemClock });

  const taxCategory = catalogue.createTaxCategory(BIZ, "GST 18%");
  const location = inventory.createLocation(BIZ, "Main warehouse");
  const bankRecord = banking.createBankAccount({
    businessId: BIZ,
    name: "HDFC Current Account",
    ledgerAccountCode: bank.code,
    accountNumberMasked: "XXXX4321",
    ifsc: "HDFC0000001",
  });

  // Effective 18% rules for intra-state (CGST+SGST) and inter-state (IGST).
  store.insertTaxRule({
    id: "rule-18-intra",
    businessId: BIZ,
    taxCategoryId: taxCategory.id,
    supplyType: "INTRASTATE",
    effectiveFrom: "2026-01-01",
    components: [
      { code: "CGST", rate: Decimal.fromString("0.09"), inputEligible: true },
      { code: "SGST", rate: Decimal.fromString("0.09"), inputEligible: true },
    ],
    sourceNote: "CA fixture",
  });
  store.insertTaxRule({
    id: "rule-18-inter",
    businessId: BIZ,
    taxCategoryId: taxCategory.id,
    supplyType: "INTERSTATE",
    effectiveFrom: "2026-01-01",
    components: [{ code: "IGST", rate: Decimal.fromString("0.18"), inputEligible: true }],
    sourceNote: "CA fixture",
  });

  return {
    store,
    ledger,
    tax,
    inventory,
    catalogue,
    parties,
    sales,
    purchasing,
    payments,
    migration,
    reports,
    gst,
    banking,
    taxCategoryId: taxCategory.id,
    locationId: location.id,
    bankAccountCode: bank.code,
    bankAccountId: bankRecord.id,
  };
}

export function makeCustomer(finos: Finos, name = "Acme Traders", gstin?: string) {
  return finos.parties.create(
    { businessId: BIZ, name, gstin, kind: "CUSTOMER", addresses: [{ line1: "1 MG Road", city: "Pune", stateCode: "27", pincode: "411001" }] },
    "2026-11-01",
  );
}

export function makeSupplier(finos: Finos, name = "Supplier Co", stateCode = "27") {
  return finos.parties.create(
    { businessId: BIZ, name, kind: "SUPPLIER", addresses: [{ line1: "2 FC Road", city: "Pune", stateCode, pincode: "411005" }] },
    "2026-11-01",
  );
}

export function makeInterstateCustomer(finos: Finos, name = "Delhi Buyer") {
  return finos.parties.create(
    {
      businessId: BIZ,
      name,
      gstin: "07ABCDE1234F1Z5",
      kind: "CUSTOMER",
      addresses: [{ line1: "3 Connaught Place", city: "New Delhi", stateCode: "07", pincode: "110001" }],
    },
    "2026-11-01",
  );
}

export function makeItem(finos: Finos, sku = "SKU-001", name = "Widget") {
  return finos.catalogue.createItem({
    businessId: BIZ,
    sku,
    name,
    hsn: "8479",
    baseUnit: "NOS",
    taxCategoryId: finos.taxCategoryId,
  });
}

export const qty = (v: string) => Decimal.fromString(v);
export const price = (v: string) => Decimal.fromString(v);
export const rs = (v: string) => Money.fromRupees(v);
