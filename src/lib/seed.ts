import type {
  Account,
  Bill,
  Business,
  Invoice,
  Item,
  Journal,
  Party,
  Receipt,
  StockMovement,
  Payment,
} from "./types";

// All money values are integer paise per build plan §4.
// The demo business is a Pune wholesaler of fast-moving consumer goods.

export const BUSINESS: Business = {
  id: "biz_anand_traders",
  name: "Anand Traders",
  legalName: "Anand Traders Pvt. Ltd.",
  gstin: "27AABCA1234F1Z9",
  city: "Pune",
  state: "Maharashtra",
  placeOfSupply: "27-Maharashtra",
  fy: "FY 2026-27",
  period: "2026-10",
  currency: "INR",
};

export const ACCOUNTS: Account[] = [
  // Assets
  { code: "1000", name: "Cash in Hand", type: "asset", isControl: false, openingBalance: 50_000_00 },
  { code: "1100", name: "HDFC Bank — Current", type: "asset", isControl: false, openingBalance: 3_80_000_00 },
  { code: "1200", name: "Razorpay Clearing", type: "asset", isControl: false, openingBalance: 0 },
  { code: "1300", name: "Trade Receivables", type: "asset", isControl: true, openingBalance: 12_45_000_00 },
  { code: "1310", name: "Unallocated Receipts", type: "asset", isControl: false, openingBalance: 0 },
  { code: "1400", name: "Inventory", type: "asset", isControl: true, openingBalance: 23_63_400_00 },
  { code: "1500", name: "Input Tax — CGST", type: "asset", isControl: false, openingBalance: 1_20_000_00 },
  { code: "1501", name: "Input Tax — SGST", type: "asset", isControl: false, openingBalance: 1_20_000_00 },
  { code: "1502", name: "Input Tax — IGST", type: "asset", isControl: false, openingBalance: 35_000_00 },
  // Liabilities
  { code: "2100", name: "Trade Payables", type: "liability", isControl: true, openingBalance: -9_80_000_00 },
  { code: "2200", name: "Output Tax — CGST", type: "liability", isControl: false, openingBalance: 0 },
  { code: "2201", name: "Output Tax — SGST", type: "liability", isControl: false, openingBalance: 0 },
  { code: "2202", name: "Output Tax — IGST", type: "liability", isControl: false, openingBalance: 0 },
  { code: "2300", name: "Customer Advances", type: "liability", isControl: false, openingBalance: 0 },
  // Equity
  { code: "3000", name: "Opening Equity", type: "equity", isControl: false, openingBalance: 0 },
  { code: "3100", name: "Owner Capital", type: "equity", isControl: false, openingBalance: 0 },
  // Income
  { code: "4000", name: "Sales Revenue", type: "income", isControl: false, openingBalance: 0 },
  { code: "4100", name: "Sales Returns", type: "income", isControl: false, openingBalance: 0 },
  // Expense
  { code: "5000", name: "Cost of Goods Sold", type: "expense", isControl: false, openingBalance: 0 },
  { code: "5100", name: "Payment Provider Fees", type: "expense", isControl: false, openingBalance: 0 },
  { code: "5200", name: "Rent", type: "expense", isControl: false, openingBalance: 0 },
  { code: "5300", name: "Salaries", type: "expense", isControl: false, openingBalance: 0 },
  { code: "5400", name: "Round-Off", type: "expense", isControl: false, openingBalance: 0 },
];

// Compute opening equity to balance the trial balance.
// Total debits (assets) = 50k + 3.80L + 12.45L + 23.634L + 1.20L + 1.20L + 35k = 43.134L
// Total credits (liabilities) = 9.80L
// Equity opening = 43.134L - 9.80L = 33.334L (credit)
ACCOUNTS.find((a) => a.code === "3000")!.openingBalance = -33_33_400_00;

export const PARTIES: Party[] = [
  {
    id: "p_mahalaxmi_stores",
    name: "Mahalaxmi Stores",
    type: "customer",
    gstin: "27AAHCM1234A1Z1",
    phone: "+91 98220 11122",
    city: "Pune",
    state: "Maharashtra",
    placeOfSupply: "27-Maharashtra",
    creditDays: 30,
    openingReceivable: 2_50_000_00,
    openingPayable: 0,
    createdAt: "2026-04-01",
  },
  {
    id: "p_sai_distributors",
    name: "Sai Distributors",
    type: "customer",
    gstin: "27AAFCS5678B1Z7",
    phone: "+91 98220 33344",
    city: "Mumbai",
    state: "Maharashtra",
    placeOfSupply: "27-Maharashtra",
    creditDays: 45,
    openingReceivable: 4_20_000_00,
    openingPayable: 0,
    createdAt: "2026-04-01",
  },
  {
    id: "p_krishna_kirana",
    name: "Krishna Kirana Mart",
    type: "customer",
    gstin: "29AAHCK9012C1ZN",
    phone: "+91 80123 45678",
    city: "Bengaluru",
    state: "Karnataka",
    placeOfSupply: "29-Karnataka",
    creditDays: 30,
    openingReceivable: 3_15_000_00,
    openingPayable: 0,
    createdAt: "2026-04-01",
  },
  {
    id: "p_bharat_wholesale",
    name: "Bharat Wholesale",
    type: "customer",
    gstin: "27AAFCB3456D1ZW",
    phone: "+91 98220 55566",
    city: "Pune",
    state: "Maharashtra",
    placeOfSupply: "27-Maharashtra",
    creditDays: 15,
    openingReceivable: 2_60_000_00,
    openingPayable: 0,
    createdAt: "2026-05-12",
  },
  {
    id: "p_shree_supplier",
    name: "Shree Suppliers",
    type: "supplier",
    gstin: "27AAHCS7890E1ZX",
    phone: "+91 98220 77788",
    city: "Pune",
    state: "Maharashtra",
    placeOfSupply: "27-Maharashtra",
    creditDays: 30,
    openingReceivable: 0,
    openingPayable: 5_40_000_00,
    createdAt: "2026-04-01",
  },
  {
    id: "p_global_imports",
    name: "Global Imports Co.",
    type: "supplier",
    gstin: "27AABCG2345F1ZX",
    phone: "+91 22 6789 1234",
    city: "Mumbai",
    state: "Maharashtra",
    placeOfSupply: "27-Maharashtra",
    creditDays: 60,
    openingReceivable: 0,
    openingPayable: 4_40_000_00,
    createdAt: "2026-04-01",
  },
  {
    id: "p_modern_retail",
    name: "Modern Retail Chain",
    type: "both",
    gstin: "27AAFCM6789G1ZX",
    phone: "+91 98220 99900",
    city: "Pune",
    state: "Maharashtra",
    placeOfSupply: "27-Maharashtra",
    creditDays: 30,
    openingReceivable: 0,
    openingPayable: 0,
    createdAt: "2026-06-01",
  },
];

export const ITEMS: Item[] = [
  {
    id: "i_atta_5kg",
    sku: "ATA-5KG",
    name: "Whole Wheat Atta 5kg",
    hsn: "1101",
    unit: "Bag",
    taxRate: 5,
    salePrice: 285_00,
    purchasePrice: 245_00,
    openingQty: 800,
    openingValue: 1_96_000_00,
    reorderLevel: 150,
  },
  {
    id: "i_rice_25kg",
    sku: "RICE-25KG",
    name: "Sona Masoor Rice 25kg",
    hsn: "1006",
    unit: "Bag",
    taxRate: 5,
    salePrice: 1_450_00,
    purchasePrice: 1_280_00,
    openingQty: 350,
    openingValue: 4_48_000_00,
    reorderLevel: 80,
  },
  {
    id: "i_oil_15l",
    sku: "OIL-15L",
    name: "Sunflower Oil 15L Tin",
    hsn: "1512",
    unit: "Tin",
    taxRate: 5,
    salePrice: 1_980_00,
    purchasePrice: 1_750_00,
    openingQty: 220,
    openingValue: 3_85_000_00,
    reorderLevel: 60,
  },
  {
    id: "i_sugar_50kg",
    sku: "SUG-50KG",
    name: "Refined Sugar 50kg",
    hsn: "1701",
    unit: "Bag",
    taxRate: 5,
    salePrice: 2_350_00,
    purchasePrice: 2_180_00,
    openingQty: 150,
    openingValue: 3_27_000_00,
    reorderLevel: 50,
  },
  {
    id: "i_tea_5kg",
    sku: "TEA-5KG",
    name: "Premium Tea 5kg Pack",
    hsn: "0902",
    unit: "Pack",
    taxRate: 5,
    salePrice: 980_00,
    purchasePrice: 820_00,
    openingQty: 400,
    openingValue: 3_28_000_00,
    reorderLevel: 100,
  },
  {
    id: "i_biscuit_box",
    sku: "BIS-BOX",
    name: "Biscuit Variety Box 24pc",
    hsn: "1905",
    unit: "Box",
    taxRate: 18,
    salePrice: 540_00,
    purchasePrice: 425_00,
    openingQty: 600,
    openingValue: 2_55_000_00,
    reorderLevel: 120,
  },
  {
    id: "i_soap_box",
    sku: "SOAP-BOX",
    name: "Bathing Soap Carton 72pc",
    hsn: "3401",
    unit: "Carton",
    taxRate: 18,
    salePrice: 1_290_00,
    purchasePrice: 1_080_00,
    openingQty: 180,
    openingValue: 1_94_400_00,
    reorderLevel: 40,
  },
  {
    id: "i_detergent_5kg",
    sku: "DET-5KG",
    name: "Detergent Powder 5kg",
    hsn: "3402",
    unit: "Pack",
    taxRate: 18,
    salePrice: 720_00,
    purchasePrice: 590_00,
    openingQty: 280,
    openingValue: 1_65_200_00,
    reorderLevel: 70,
  },
  {
    id: "i_shampoo_box",
    sku: "SHMP-BOX",
    name: "Shampoo Sachet Box 200pc",
    hsn: "3305",
    unit: "Box",
    taxRate: 18,
    salePrice: 880_00,
    purchasePrice: 720_00,
    openingQty: 90,
    openingValue: 64_800_00,
    reorderLevel: 30,
  },
];

// Compute the actual opening equity for verification.
// (Already set above as -28_30_000_00.)

// We'll seed journals, invoices, bills, receipts, payments, stock movements
// in the store init function — keeping the seed file readable.
// This file exports the static catalogue; the runtime-built records come next.

export const SEED_DATES = {
  today: "2026-10-31",
  periodStart: "2026-10-01",
  periodEnd: "2026-10-31",
};

export type SeedData = {
  business: Business;
  accounts: Account[];
  parties: Party[];
  items: Item[];
  invoices: Invoice[];
  bills: Bill[];
  receipts: Receipt[];
  payments: Payment[];
  journals: Journal[];
  stockMovements: StockMovement[];
};

// Placeholder — built in store init. Re-exported to keep types clean.
export const SEED: SeedData = {
  business: BUSINESS,
  accounts: ACCOUNTS,
  parties: PARTIES,
  items: ITEMS,
  invoices: [],
  bills: [],
  receipts: [],
  payments: [],
  journals: [],
  stockMovements: [],
};
