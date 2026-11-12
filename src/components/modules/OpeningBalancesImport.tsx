"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { SectionCard, Pill } from "@/components/fui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useStore } from "@/lib/store";
import { postCommand } from "@/lib/commandClient";
import { formatINR } from "@/lib/money";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileCode,
  FileText,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";

// Standard Chart of Accounts codes matching @finos/domain
export const STANDARD_ACCOUNTS = [
  { code: "1000", name: "Cash in Hand", type: "asset" },
  { code: "1100", name: "Bank Account", type: "asset" },
  { code: "1200", name: "Provider Clearing", type: "asset" },
  { code: "1300", name: "Accounts Receivable (Sundry Debtors)", type: "asset" },
  { code: "1400", name: "Inventory (Stock on Hand)", type: "asset" },
  { code: "1500", name: "Input GST", type: "asset" },
  { code: "2000", name: "Accounts Payable (Sundry Creditors)", type: "liability" },
  { code: "2100", name: "Unallocated Receipts", type: "liability" },
  { code: "2200", name: "Customer Advances", type: "liability" },
  { code: "2300", name: "Output GST", type: "liability" },
  { code: "3000", name: "Opening Equity / Capital", type: "equity" },
  { code: "4000", name: "Sales", type: "income" },
  { code: "5000", name: "Cost of Goods Sold", type: "expense" },
  { code: "5100", name: "Operating Expenses", type: "expense" },
  { code: "5900", name: "Rounding", type: "expense" },
] as const;

export interface TrialBalanceRow {
  account: string;
  name?: string;
  debit: string;
  credit: string;
}

export interface OpenReceivableRow {
  partyId: string;
  partyName?: string;
  reference: string;
  amount: string;
  dueDate: string;
}

export interface OpenPayableRow {
  supplierId: string;
  supplierName?: string;
  reference: string;
  amount: string;
  dueDate: string;
}

export interface OpeningStockRow {
  itemId: string;
  itemName?: string;
  locationId: string;
  quantity: string;
  value: string;
}

interface OpeningItemFromApi {
  id: string;
  businessId: string;
  type: "RECEIVABLE" | "PAYABLE";
  partyId: string;
  reference: string;
  amount: string | { paise: string };
  dueDate: string;
}

interface PostOpeningBalancesResult {
  journalId: string;
  openingItems: OpeningItemFromApi[];
}

// Sample Tally XML export for one-click testing
const SAMPLE_TALLY_XML = `<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="Cash">
            <NAME>Cash</NAME>
            <PARENT>Cash-in-hand</PARENT>
            <OPENINGBALANCE>25000.00</OPENINGBALANCE>
          </LEDGER>
        </TALLYMESSAGE>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="HDFC Current Account">
            <NAME>HDFC Current Account</NAME>
            <PARENT>Bank Accounts</PARENT>
            <OPENINGBALANCE>150000.00</OPENINGBALANCE>
          </LEDGER>
        </TALLYMESSAGE>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="Parekh Distributors">
            <NAME>Parekh Distributors</NAME>
            <PARENT>Sundry Debtors</PARENT>
            <OPENINGBALANCE>45000.00</OPENINGBALANCE>
            <PARTYGSTIN>27AABCA1234A1Z5</PARTYGSTIN>
          </LEDGER>
        </TALLYMESSAGE>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="Vibrant Steel Traders">
            <NAME>Vibrant Steel Traders</NAME>
            <PARENT>Sundry Creditors</PARENT>
            <OPENINGBALANCE>-30000.00</OPENINGBALANCE>
            <PARTYGSTIN>27AABCS5678B1Z2</PARTYGSTIN>
          </LEDGER>
        </TALLYMESSAGE>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="Finished Goods Stock">
            <NAME>Finished Goods Stock</NAME>
            <PARENT>Stock-in-hand</PARENT>
            <OPENINGBALANCE>60000.00</OPENINGBALANCE>
          </LEDGER>
        </TALLYMESSAGE>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="Share Capital">
            <NAME>Share Capital</NAME>
            <PARENT>Capital Account</PARENT>
            <OPENINGBALANCE>-250000.00</OPENINGBALANCE>
          </LEDGER>
        </TALLYMESSAGE>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <STOCKITEM NAME="Steel Rod 12mm">
            <NAME>Steel Rod 12mm</NAME>
            <BASEUNITS>NOS</BASEUNITS>
            <GSTDETAILS><HSNCODE>7214</HSNCODE></GSTDETAILS>
            <OPENINGBALANCE>50 NOS</OPENINGBALANCE>
            <OPENINGRATE>1200.00/NOS</OPENINGRATE>
            <OPENINGVALUE>60000.00</OPENINGVALUE>
          </STOCKITEM>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

/** Parse number safely, avoiding NaN */
function parseNum(val: string | number | undefined): number {
  if (val === undefined || val === null) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  const cleaned = val.replace(/,/g, "").trim();
  const n = parseFloat(cleaned);
  return Number.isNaN(n) ? 0 : n;
}

const MONEY_INPUT = /^\d+(?:\.\d{1,2})?$/;
const QUANTITY_INPUT = /^\d+(?:\.\d{1,6})?$/;

function validDecimalInput(value: string, pattern: RegExp): boolean {
  return pattern.test(value.trim()) && Number.isFinite(Number(value));
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Format rupee string with 2 decimals */
function toRupeeStr(val: number): string {
  return Math.abs(val).toFixed(2);
}

/**
 * Tally XML parser.
 * Rejects XXE per spec, extracts LEDGER and STOCKITEM elements.
 */
function parseTallyXml(xml: string) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new Error("XML external entities (XXE) are rejected for security.");
  }

  let doc: Document;
  if (typeof window !== "undefined" && window.DOMParser) {
    const parser = new window.DOMParser();
    doc = parser.parseFromString(xml, "text/xml");
    const errorNode = doc.querySelector("parsererror");
    if (errorNode) {
      throw new Error(`XML Parse Error: ${errorNode.textContent?.slice(0, 100) ?? "Invalid XML"}`);
    }
  } else {
    throw new Error("DOMParser is required for XML parsing in browser.");
  }

  const ledgerEls = Array.from(doc.querySelectorAll("LEDGER"));
  const stockEls = Array.from(doc.querySelectorAll("STOCKITEM"));

  const ledgers = ledgerEls.map((el) => {
    const name = el.getAttribute("NAME") || el.querySelector("NAME")?.textContent || "";
    const parent = el.querySelector("PARENT")?.textContent || el.querySelector("GROUP")?.textContent || "";
    const openingBal = el.querySelector("OPENINGBALANCE")?.textContent || el.querySelector("OPENINGBALANCEAMOUNT")?.textContent || "0";
    const gstin = el.querySelector("PARTYGSTIN")?.textContent || el.querySelector("GSTIN")?.textContent || el.querySelector("REGISTRATIONNUMBER")?.textContent || "";
    const phone = el.querySelector("LEDGERPHONE")?.textContent || "";
    const email = el.querySelector("LEDGEREMAIL")?.textContent || "";
    return { name: name.trim(), parent: parent.trim(), openingBal: openingBal.trim(), gstin: gstin.trim(), phone: phone.trim(), email: email.trim() };
  }).filter((l) => l.name);

  const stockItems = stockEls.map((el) => {
    const name = el.getAttribute("NAME") || el.querySelector("NAME")?.textContent || "";
    const hsn = el.querySelector("GSTDETAILS HSNCODE")?.textContent || el.querySelector("HSNCODE")?.textContent || "";
    const baseUnit = el.querySelector("BASEUNITS")?.textContent || el.querySelector("BASEUNIT")?.textContent || "NOS";
    const rawQty = el.querySelector("OPENINGBALANCE")?.textContent || el.querySelector("OPENINGQTY")?.textContent || "0";
    const qtyMatch = rawQty.match(/[0-9.]+/);
    const quantity = qtyMatch ? qtyMatch[0] : "0";
    const rawVal = el.querySelector("OPENINGVALUE")?.textContent || el.querySelector("OPENINGBALANCE")?.textContent || "0";
    const valMatch = rawVal.match(/[0-9.]+/);
    const value = valMatch ? valMatch[0] : "0";
    return { name: name.trim(), hsn: hsn.trim(), baseUnit: baseUnit.trim(), quantity, value };
  }).filter((s) => s.name);

  return { ledgers, stockItems };
}

export function OpeningBalancesImport() {
  const accounts = useStore((state) => state.accounts);
  const parties = useStore((state) => state.parties);
  const items = useStore((state) => state.items);
  const locations = useStore((state) => state.locations);
  const business = useStore((state) => state.business);
  const activeLocations = useMemo(() => locations.filter((location) => location.active), [locations]);
  const detectedLocationId = activeLocations[0]?.id ?? "";

  // Wizard state
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [sourceMode, setSourceMode] = useState<"tally" | "manual">("tally");
  const [cutoffDate, setCutoffDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [xmlContent, setXmlContent] = useState("");
  const [parseLog, setParseLog] = useState<{ ledgers: number; stock: number } | null>(null);

  // Migration data
  const [trialBalance, setTrialBalance] = useState<TrialBalanceRow[]>([
    { account: "1000", name: "Cash in Hand", debit: "0.00", credit: "0.00" },
    { account: "1100", name: "Bank Account", debit: "0.00", credit: "0.00" },
    { account: "1300", name: "Accounts Receivable", debit: "0.00", credit: "0.00" },
    { account: "1400", name: "Inventory", debit: "0.00", credit: "0.00" },
    { account: "2000", name: "Accounts Payable", debit: "0.00", credit: "0.00" },
    { account: "3000", name: "Opening Equity", debit: "0.00", credit: "0.00" },
  ]);

  const [openReceivables, setOpenReceivables] = useState<OpenReceivableRow[]>([]);
  const [openPayables, setOpenPayables] = useState<OpenPayableRow[]>([]);
  const [openingStock, setOpeningStock] = useState<OpeningStockRow[]>([]);

  // Server state / submission
  const [loading, setLoading] = useState(false);
  const [postedItems, setPostedItems] = useState<OpeningItemFromApi[] | null>(null);
  const [alreadyPosted, setAlreadyPosted] = useState<boolean>(false);
  const [showPostedDetails, setShowPostedDetails] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [successResult, setSuccessResult] = useState<PostOpeningBalancesResult | null>(null);

  // Fetch initial state: check if opening balances have already been posted
  const checkExistingOpeningBalances = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/imports/opening-balances", { cache: "no-store" });
      if (res.ok) {
        const body = (await res.json()) as { data?: { posted?: boolean; items?: OpeningItemFromApi[] } };
        setPostedItems(body.data?.items ?? []);
        setAlreadyPosted(body.data?.posted === true);
      }
    } catch {
      // Backend may be offline or unmigrated; keep silent
    }
  }, []);

  useEffect(() => {
    void checkExistingOpeningBalances();
  }, [checkExistingOpeningBalances]);

  // Calculations for Trial Balance
  const totalDebits = useMemo(() => {
    return trialBalance.reduce((sum, r) => sum + parseNum(r.debit), 0);
  }, [trialBalance]);

  const totalCredits = useMemo(() => {
    return trialBalance.reduce((sum, r) => sum + parseNum(r.credit), 0);
  }, [trialBalance]);

  const tbDifference = useMemo(() => {
    return Math.round((totalDebits - totalCredits) * 100) / 100;
  }, [totalDebits, totalCredits]);

  const isTbBalanced = useMemo(() => {
    return Math.abs(tbDifference) < 0.005 && totalDebits > 0;
  }, [tbDifference, totalDebits]);

  // Subledger totals
  const arDetailTotal = useMemo(() => {
    return openReceivables.reduce((sum, r) => sum + parseNum(r.amount), 0);
  }, [openReceivables]);

  // In UI, user enters natural positive amount owed (e.g. ₹30,000).
  const apDetailTotalNatural = useMemo(() => {
    return openPayables.reduce((sum, r) => sum + parseNum(r.amount), 0);
  }, [openPayables]);

  const stockDetailTotal = useMemo(() => {
    return openingStock.reduce((sum, r) => sum + parseNum(r.value), 0);
  }, [openingStock]);

  // Control account amounts from Trial Balance (Control = Debit - Credit)
  const arControlValue = useMemo(() => {
    const row = trialBalance.find((r) => r.account === "1300");
    if (!row) return 0;
    return parseNum(row.debit) - parseNum(row.credit);
  }, [trialBalance]);

  const apControlValue = useMemo(() => {
    const row = trialBalance.find((r) => r.account === "2000");
    if (!row) return 0;
    // AP is liability: debit - credit is usually negative
    return parseNum(row.debit) - parseNum(row.credit);
  }, [trialBalance]);

  const inventoryControlValue = useMemo(() => {
    const row = trialBalance.find((r) => r.account === "1400");
    if (!row) return 0;
    return parseNum(row.debit) - parseNum(row.credit);
  }, [trialBalance]);

  // Reconciled statuses
  const isArReconciled = useMemo(() => {
    return Math.abs(arControlValue - arDetailTotal) < 0.01;
  }, [arControlValue, arDetailTotal]);

  const isApReconciled = useMemo(() => {
    // Control is (debit - credit) which equals -apDetailTotalNatural
    return Math.abs(Math.abs(apControlValue) - apDetailTotalNatural) < 0.01;
  }, [apControlValue, apDetailTotalNatural]);

  const isStockReconciled = useMemo(() => {
    return Math.abs(inventoryControlValue - stockDetailTotal) < 0.01;
  }, [inventoryControlValue, stockDetailTotal]);

  // Auto-balance trial balance figure into Opening Equity (3000)
  const autoBalanceOpeningEquity = () => {
    setTrialBalance((prev) => {
      const rows = [...prev];
      let eqIdx = rows.findIndex((r) => r.account === "3000");
      if (eqIdx === -1) {
        rows.push({ account: "3000", name: "Opening Equity", debit: "0.00", credit: "0.00" });
        eqIdx = rows.length - 1;
      }
      const otherDebits = rows.reduce((s, r, i) => (i === eqIdx ? s : s + parseNum(r.debit)), 0);
      const otherCredits = rows.reduce((s, r, i) => (i === eqIdx ? s : s + parseNum(r.credit)), 0);

      const diff = otherDebits - otherCredits;
      if (diff >= 0) {
        rows[eqIdx] = { ...rows[eqIdx], debit: "0.00", credit: toRupeeStr(diff) };
      } else {
        rows[eqIdx] = { ...rows[eqIdx], debit: toRupeeStr(-diff), credit: "0.00" };
      }
      return rows;
    });
  };

  // Sync Control Accounts from Subledger Details
  const syncArControl = () => {
    setTrialBalance((prev) =>
      prev.map((r) =>
        r.account === "1300"
          ? { ...r, debit: toRupeeStr(arDetailTotal), credit: "0.00" }
          : r
      )
    );
  };

  const syncApControl = () => {
    setTrialBalance((prev) =>
      prev.map((r) =>
        r.account === "2000"
          ? { ...r, debit: "0.00", credit: toRupeeStr(apDetailTotalNatural) }
          : r
      )
    );
  };

  const syncStockControl = () => {
    setTrialBalance((prev) =>
      prev.map((r) =>
        r.account === "1400"
          ? { ...r, debit: toRupeeStr(stockDetailTotal), credit: "0.00" }
          : r
      )
    );
  };

  // Parse Tally XML input
  const handleParseTallyXml = () => {
    setErrorMessage("");
    if (!xmlContent.trim()) {
      setErrorMessage("Please paste or upload Tally XML content first.");
      return;
    }
    try {
      const { ledgers, stockItems } = parseTallyXml(xmlContent);

      // Map ledgers to Chart of Accounts
      const tbMap: Record<string, { name: string; debit: number; credit: number }> = {};

      const arRows: OpenReceivableRow[] = [];
      const apRows: OpenPayableRow[] = [];
      let nextRefSeq = 1;

      for (const l of ledgers) {
        const rawAmt = l.openingBal.trim();
        const clean = rawAmt.replace(/[^0-9.-]/g, "");
        const num = Math.abs(parseFloat(clean) || 0);
        const lowerGroup = l.parent.toLowerCase();
        const lowerName = l.name.toLowerCase();

        // Check if credit or debit
        const isCr = /cr/i.test(rawAmt) || rawAmt.startsWith("-") ||
          lowerGroup.includes("creditor") || lowerGroup.includes("capital") || lowerGroup.includes("liability");

        let code = "1000";
        let defaultName = l.name;

        if (lowerGroup.includes("debtor") || lowerName.includes("debtor")) {
          code = "1300";
          defaultName = "Accounts Receivable";
          if (num > 0) {
            // Imported names must be mapped to an existing workspace party.
            const matched = parties.find((p) => p.name.toLowerCase() === l.name.toLowerCase());
            arRows.push({
              partyId: matched?.id ?? "",
              partyName: l.name,
              reference: `OB-AR-${nextRefSeq++}`,
              amount: toRupeeStr(num),
              dueDate: cutoffDate,
            });
          }
        } else if (lowerGroup.includes("creditor") || lowerName.includes("creditor")) {
          code = "2000";
          defaultName = "Accounts Payable";
          if (num > 0) {
            const matched = parties.find((p) => p.name.toLowerCase() === l.name.toLowerCase());
            apRows.push({
              supplierId: matched?.id ?? "",
              supplierName: l.name,
              reference: `OB-AP-${nextRefSeq++}`,
              amount: toRupeeStr(num),
              dueDate: cutoffDate,
            });
          }
        } else if (lowerGroup.includes("bank") || lowerName.includes("bank")) {
          code = "1100";
          defaultName = "Bank Account";
        } else if (lowerGroup.includes("cash") || lowerName.includes("cash")) {
          code = "1000";
          defaultName = "Cash in Hand";
        } else if (lowerGroup.includes("stock") || lowerGroup.includes("inventory") || lowerName.includes("stock")) {
          code = "1400";
          defaultName = "Inventory";
        } else if (lowerGroup.includes("capital") || lowerGroup.includes("equity") || lowerGroup.includes("reserve")) {
          code = "3000";
          defaultName = "Opening Equity";
        } else {
          code = isCr ? "2000" : "1000";
        }

        if (!tbMap[code]) {
          const std = STANDARD_ACCOUNTS.find((a) => a.code === code);
          tbMap[code] = { name: std ? std.name : defaultName, debit: 0, credit: 0 };
        }

        if (isCr) {
          tbMap[code].credit += num;
        } else {
          tbMap[code].debit += num;
        }
      }

      // Map stock items
      const stockRows: OpeningStockRow[] = [];
      let totalStockVal = 0;
      for (const s of stockItems) {
        const matchedItem = items.find((i) => i.name.toLowerCase() === s.name.toLowerCase());
        const val = parseNum(s.value);
        totalStockVal += val;
        stockRows.push({
          itemId: matchedItem?.id ?? "",
          itemName: s.name,
          locationId: detectedLocationId,
          quantity: s.quantity || "1",
          value: toRupeeStr(val),
        });
      }

      // If stock items parsed and inventory control missing, add inventory row
      if (stockRows.length > 0 && (!tbMap["1400"] || tbMap["1400"].debit === 0)) {
        if (!tbMap["1400"]) {
          tbMap["1400"] = { name: "Inventory", debit: 0, credit: 0 };
        }
        tbMap["1400"].debit = totalStockVal;
      }

      // Convert to rows
      const newTb: TrialBalanceRow[] = Object.entries(tbMap).map(([acc, data]) => ({
        account: acc,
        name: data.name,
        debit: toRupeeStr(data.debit),
        credit: toRupeeStr(data.credit),
      }));

      // Ensure 3000 equity row exists
      if (!newTb.some((r) => r.account === "3000")) {
        newTb.push({ account: "3000", name: "Opening Equity", debit: "0.00", credit: "0.00" });
      }

      setTrialBalance(newTb);
      setOpenReceivables(arRows);
      setOpenPayables(apRows);
      setOpeningStock(stockRows);
      setParseLog({ ledgers: ledgers.length, stock: stockItems.length });
      setStep(2);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to parse Tally XML");
    }
  };

  // Pre-fill demo data
  const loadDemoTemplate = () => {
    const demoDate = new Date().toISOString().slice(0, 10);
    setCutoffDate(demoDate);
    const customer = parties.find((p) => p.type === "customer" || p.type === "both") ?? parties[0];
    const supplier = parties.find((p) => p.type === "supplier" || p.type === "both") ?? parties[0];
    const item1 = items[0];
    const item2 = items[1];

    const arRow: OpenReceivableRow = {
      partyId: customer?.id ?? "",
      partyName: customer?.name ?? "Parekh Distributors",
      reference: "OB-AR-001",
      amount: "50000.00",
      dueDate: demoDate,
    };

    const apRow: OpenPayableRow = {
      supplierId: supplier?.id ?? "",
      supplierName: supplier?.name ?? "Vibrant Steel Traders",
      reference: "OB-AP-001",
      amount: "30000.00",
      dueDate: demoDate,
    };

    const stockRows: OpeningStockRow[] = [
      {
        itemId: item1?.id ?? "",
        itemName: item1?.name ?? "Steel Rod 12mm",
        locationId: detectedLocationId,
        quantity: "50",
        value: "60000.00",
      },
      ...(item2
        ? [
            {
              itemId: item2.id,
              itemName: item2.name,
              locationId: detectedLocationId,
              quantity: "20",
              value: "20000.00",
            },
          ]
        : []),
    ];

    const stockSum = stockRows.reduce((s, r) => s + parseNum(r.value), 0);

    const demoTb: TrialBalanceRow[] = [
      { account: "1000", name: "Cash in Hand", debit: "20000.00", credit: "0.00" },
      { account: "1100", name: "Bank Account", debit: "150000.00", credit: "0.00" },
      { account: "1300", name: "Accounts Receivable", debit: "50000.00", credit: "0.00" },
      { account: "1400", name: "Inventory", debit: toRupeeStr(stockSum), credit: "0.00" },
      { account: "2000", name: "Accounts Payable", debit: "0.00", credit: "30000.00" },
      {
        account: "3000",
        name: "Opening Equity",
        debit: "0.00",
        credit: toRupeeStr(20000 + 150000 + 50000 + stockSum - 30000),
      },
    ];

    setTrialBalance(demoTb);
    setOpenReceivables([arRow]);
    setOpenPayables([apRow]);
    setOpeningStock(stockRows);
    setStep(2);
  };

  const trialBalanceRowsValid = useMemo(() => {
    const seen = new Set<string>();
    return trialBalance.every((row) => {
      const debitValid = validDecimalInput(row.debit, MONEY_INPUT);
      const creditValid = validDecimalInput(row.credit, MONEY_INPUT);
      const knownAccount = accounts.some((account) => account.code === row.account);
      const duplicate = seen.has(row.account);
      seen.add(row.account);
      return debitValid && creditValid && knownAccount && !duplicate && !(parseNum(row.debit) > 0 && parseNum(row.credit) > 0);
    });
  }, [accounts, trialBalance]);

  const receivableRowsValid = useMemo(() => openReceivables.every((row) => {
    const party = parties.find((entry) => entry.id === row.partyId);
    return Boolean(
      party && party.type !== "supplier" && row.reference.trim() && validDate(row.dueDate) &&
      validDecimalInput(row.amount, MONEY_INPUT) && parseNum(row.amount) > 0,
    );
  }), [openReceivables, parties]);

  const payableRowsValid = useMemo(() => openPayables.every((row) => {
    const supplier = parties.find((entry) => entry.id === row.supplierId);
    return Boolean(
      supplier && supplier.type !== "customer" && row.reference.trim() && validDate(row.dueDate) &&
      validDecimalInput(row.amount, MONEY_INPUT) && parseNum(row.amount) > 0,
    );
  }), [openPayables, parties]);

  const stockRowsValid = useMemo(() => openingStock.every((row) => (
    items.some((item) => item.id === row.itemId) &&
    activeLocations.some((location) => location.id === row.locationId) &&
    validDecimalInput(row.quantity, QUANTITY_INPUT) && parseNum(row.quantity) > 0 &&
    validDecimalInput(row.value, MONEY_INPUT) && parseNum(row.value) >= 0
  )), [activeLocations, items, openingStock]);

  // Pre-flight checks for Step 4
  const preflightChecks = useMemo(() => {
    return [
      {
        id: "single-posting",
        label: "Single-posting validation",
        desc: "Opening balances have not been posted previously for this workspace",
        passed: !alreadyPosted,
        blocking: true,
      },
      {
        id: "cutoff-date",
        label: "Cutoff date specified",
        desc: `Opening effective date: ${cutoffDate}`,
        passed: validDate(cutoffDate),
        blocking: true,
      },
      {
        id: "trial-balance-rows",
        label: "Trial balance rows valid",
        desc: "Every account must exist, be unique, use valid money, and have only one debit/credit side",
        passed: trialBalanceRowsValid,
        blocking: true,
      },
      {
        id: "trial-balance",
        label: "Trial balance equality",
        desc: `Debits (₹${toRupeeStr(totalDebits)}) must equal Credits (₹${toRupeeStr(totalCredits)})`,
        passed: isTbBalanced,
        blocking: true,
      },
      {
        id: "ar-reconciled",
        label: "Receivables control reconciliation",
        desc: `Account 1300 (₹${toRupeeStr(arControlValue)}) equals AR detail lines (₹${toRupeeStr(arDetailTotal)})`,
        passed: isArReconciled,
        blocking: true,
      },
      {
        id: "ap-reconciled",
        label: "Payables control reconciliation",
        desc: `Account 2000 (₹${toRupeeStr(Math.abs(apControlValue))}) equals AP detail lines (₹${toRupeeStr(apDetailTotalNatural)})`,
        passed: isApReconciled,
        blocking: true,
      },
      {
        id: "stock-reconciled",
        label: "Inventory control reconciliation",
        desc: `Account 1400 (₹${toRupeeStr(inventoryControlValue)}) equals Stock detail lines (₹${toRupeeStr(stockDetailTotal)})`,
        passed: isStockReconciled,
        blocking: true,
      },
      {
        id: "subledger-rows",
        label: "Subledger references valid",
        desc: "Every AR/AP row must use an existing matching party, reference, date, and positive amount",
        passed: receivableRowsValid && payableRowsValid,
        blocking: true,
      },
      {
        id: "stock-valid",
        label: "Stock quantity & value positive",
        desc: "Every stock row must use an existing item and active location, positive quantity, and valid non-negative value",
        passed: stockRowsValid,
        blocking: true,
      },
    ];
  }, [
    alreadyPosted,
    cutoffDate,
    trialBalanceRowsValid,
    totalDebits,
    totalCredits,
    isTbBalanced,
    arControlValue,
    arDetailTotal,
    isArReconciled,
    apControlValue,
    apDetailTotalNatural,
    isApReconciled,
    inventoryControlValue,
    stockDetailTotal,
    isStockReconciled,
    receivableRowsValid,
    payableRowsValid,
    stockRowsValid,
  ]);

  const canPost = useMemo(() => {
    return preflightChecks.every((c) => c.passed);
  }, [preflightChecks]);

  // Execute POST /api/v1/imports/opening-balances
  const handleCommit = async () => {
    setLoading(true);
    setErrorMessage("");

    try {
      // Build trial balance array for the server
      const tbPayload = trialBalance
        .filter((r) => parseNum(r.debit) > 0 || parseNum(r.credit) > 0)
        .map((r) => ({
          account: r.account,
          debit: toRupeeStr(parseNum(r.debit)),
          credit: toRupeeStr(parseNum(r.credit)),
        }));

      // In domain, AP control value is debit - credit (e.g. -30000).
      // Subledger openPayables.amount must match this sign (credit-negative).
      const apPayload = openPayables.map((r) => {
        const val = parseNum(r.amount);
        const signed = val > 0 ? -val : val;
        return {
          supplierId: r.supplierId,
          reference: r.reference,
          amount: signed.toFixed(2),
          dueDate: r.dueDate,
        };
      });

      const arPayload = openReceivables.map((r) => ({
        partyId: r.partyId,
        reference: r.reference,
        amount: toRupeeStr(parseNum(r.amount)),
        dueDate: r.dueDate,
      }));

      const stockPayload = openingStock.map((s) => ({
        itemId: s.itemId,
        locationId: s.locationId || detectedLocationId,
        quantity: parseNum(s.quantity).toString(),
        value: toRupeeStr(parseNum(s.value)),
      }));

      const payload = {
        cutoffDate,
        trialBalance: tbPayload,
        openReceivables: arPayload,
        openPayables: apPayload,
        openingStock: stockPayload,
      };

      const result = await postCommand<PostOpeningBalancesResult>(
        "/api/v1/imports/opening-balances",
        payload
      );

      setSuccessResult(result);
      setAlreadyPosted(true);
      await checkExistingOpeningBalances();
      setStep(5);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to post opening balances");
    } finally {
      setLoading(false);
    }
  };

  // If opening balances are already posted, render status banner and items
  if (alreadyPosted && step !== 5) {
    return (
      <SectionCard
        title="Opening Balances & Tally Migration"
        description="Double-entry opening balances for this business have already been posted and locked."
        right={<Pill tone="success"><Lock className="mr-1 h-3 w-3" /> Locked & Posted</Pill>}
      >
        <div className="space-y-4">
          <Alert className="border-info/30 bg-info/10">
            <Lock className="h-4 w-4 text-info" />
            <AlertTitle className="font-semibold text-info">Opening Balances Immutable</AlertTitle>
            <AlertDescription className="text-xs text-muted-foreground">
              Opening balances establish the starting trial balance, open receivables, payables, and inventory
              costing. Per standard double-entry accounting rules, opening balances are committed once at migration
              and cannot be overwritten. Any subsequent adjustments must be posted as regular journal entries in active accounting periods.
            </AlertDescription>
          </Alert>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border bg-card p-3">
              <span className="text-xs text-muted-foreground uppercase">Migration Status</span>
              <p className="text-lg font-semibold text-success flex items-center gap-1.5 mt-1">
                <CheckCircle2 className="h-5 w-5 text-success" /> Posted to Ledger
              </p>
            </div>
            <div className="rounded-lg border bg-card p-3">
              <span className="text-xs text-muted-foreground uppercase">Open Subledger Items</span>
              <p className="text-lg font-semibold mt-1">
                {postedItems ? postedItems.length : "—"} records
              </p>
            </div>
            <div className="rounded-lg border bg-card p-3">
              <span className="text-xs text-muted-foreground uppercase">Double-Entry Source</span>
              <p className="text-lg font-semibold mt-1 font-mono text-xs">
                OPENING_BALANCE.post
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowPostedDetails(!showPostedDetails)}
            >
              <FileText className="mr-1.5 h-3.5 w-3.5" />
              {showPostedDetails ? "Hide Opening Items" : "View Recorded Opening Items"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void checkExistingOpeningBalances()}
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>

          {showPostedDetails && postedItems && (
            <div className="rounded-md border max-h-72 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Type</TableHead>
                    <TableHead>Party / Supplier</TableHead>
                    <TableHead>Reference</TableHead>
                    <TableHead>Due Date</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {postedItems.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-4">
                        No open receivable/payable subledger items were attached.
                      </TableCell>
                    </TableRow>
                  ) : (
                    postedItems.map((item) => {
                      const partyName = parties.find((p) => p.id === item.partyId)?.name ?? item.partyId;
                      const rawAmt = typeof item.amount === "object" ? item.amount.paise : item.amount;
                      const amtNum = parseNum(rawAmt);
                      return (
                        <TableRow key={item.id}>
                          <TableCell>
                            <Badge variant={item.type === "RECEIVABLE" ? "default" : "secondary"} className="text-xs">
                              {item.type}
                            </Badge>
                          </TableCell>
                          <TableCell className="font-medium text-xs">{partyName}</TableCell>
                          <TableCell className="font-mono text-xs">{item.reference}</TableCell>
                          <TableCell className="text-xs">{item.dueDate}</TableCell>
                          <TableCell className="text-right text-xs font-mono font-medium">
                            {formatINR(Math.abs(amtNum) * 100)}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </SectionCard>
    );
  }

  return (
    <SectionCard
      title="Opening Balances & Tally Import Wizard"
      description={`Initialize ${business.name}'s double-entry chart of accounts, open items, and stock costing.`}
      right={<Pill tone="info">Phase 8 Migration</Pill>}
    >
      <div className="space-y-6">
        {/* Step Indicator */}
        <div className="grid grid-cols-4 gap-2 border-b pb-4 text-xs font-medium">
          <div
            className={`flex items-center gap-2 cursor-pointer pb-1 ${
              step === 1 ? "border-b-2 border-primary text-primary font-semibold" : "text-muted-foreground"
            }`}
            onClick={() => setStep(1)}
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[10px]">1</span>
            Source & Cutoff
          </div>
          <div
            className={`flex items-center gap-2 cursor-pointer pb-1 ${
              step === 2 ? "border-b-2 border-primary text-primary font-semibold" : "text-muted-foreground"
            }`}
            onClick={() => setStep(2)}
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[10px]">2</span>
            Trial Balance
          </div>
          <div
            className={`flex items-center gap-2 cursor-pointer pb-1 ${
              step === 3 ? "border-b-2 border-primary text-primary font-semibold" : "text-muted-foreground"
            }`}
            onClick={() => setStep(3)}
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[10px]">3</span>
            Subledgers (AR/AP/Stock)
          </div>
          <div
            className={`flex items-center gap-2 cursor-pointer pb-1 ${
              step === 4 ? "border-b-2 border-primary text-primary font-semibold" : "text-muted-foreground"
            }`}
            onClick={() => setStep(4)}
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[10px]">4</span>
            Preview & Commit
          </div>
        </div>

        {errorMessage && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Validation or Migration Error</AlertTitle>
            <AlertDescription className="text-xs">{errorMessage}</AlertDescription>
          </Alert>
        )}

        {/* STEP 1: SOURCE & CUTOFF */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="cutoff-date" className="text-xs font-semibold">
                  Migration Cutoff Date (YYYY-MM-DD)
                </Label>
                <Input
                  id="cutoff-date"
                  type="date"
                  value={cutoffDate}
                  onChange={(e) => setCutoffDate(e.target.value)}
                  className="mt-1"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  The cutoff date will be used as the journal posting date and inventory movement timestamp.
                </p>
              </div>

              <div>
                <Label className="text-xs font-semibold">Import Strategy</Label>
                <div className="mt-1 flex flex-col gap-2 sm:flex-row">
                  <Button
                    type="button"
                    variant={sourceMode === "tally" ? "default" : "outline"}
                    size="sm"
                    className="flex-1"
                    onClick={() => setSourceMode("tally")}
                  >
                    <FileCode className="mr-1.5 h-3.5 w-3.5" />
                    Tally XML Export
                  </Button>
                  <Button
                    type="button"
                    variant={sourceMode === "manual" ? "default" : "outline"}
                    size="sm"
                    className="flex-1"
                    onClick={() => setSourceMode("manual")}
                  >
                    <Layers className="mr-1.5 h-3.5 w-3.5" />
                    Manual / Template
                  </Button>
                </div>
              </div>
            </div>

            {sourceMode === "tally" && (
              <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileCode className="h-4 w-4 text-primary" />
                    <span className="text-sm font-medium">Tally XML Masters / Trial Balance</span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs h-7"
                    onClick={() => setXmlContent(SAMPLE_TALLY_XML)}
                  >
                    <Sparkles className="mr-1 h-3 w-3 text-warning" />
                    Load Sample Tally XML
                  </Button>
                </div>

                <div>
                  <Label htmlFor="xml-file" className="text-xs text-muted-foreground">
                    Upload Tally XML File (.xml)
                  </Label>
                  <Input
                    id="xml-file"
                    type="file"
                    accept=".xml,text/xml"
                    className="mt-1 bg-background"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onload = (evt) => {
                          setXmlContent((evt.target?.result as string) || "");
                        };
                        reader.readAsText(file);
                      }
                    }}
                  />
                </div>

                <div>
                  <Label htmlFor="xml-textarea" className="text-xs text-muted-foreground">
                    Or Paste XML Directly
                  </Label>
                  <Textarea
                    id="xml-textarea"
                    rows={6}
                    placeholder="<ENVELOPE><BODY><IMPORTDATA>...<TALLYMESSAGE>...</TALLYMESSAGE></IMPORTDATA></BODY></ENVELOPE>"
                    value={xmlContent}
                    onChange={(e) => setXmlContent(e.target.value)}
                    className="mt-1 font-mono text-xs bg-background"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button size="sm" onClick={handleParseTallyXml}>
                    <Upload className="mr-1.5 h-3.5 w-3.5" />
                    Parse & Extract Tally Masters
                  </Button>
                </div>
              </div>
            )}

            {sourceMode === "manual" && (
              <div className="rounded-lg border bg-muted/20 p-4 space-y-3">
                <p className="text-sm">
                  Initialize opening balances directly using the standard Chart of Accounts template.
                </p>
                <div className="flex items-center gap-2">
                  <Button size="sm" onClick={loadDemoTemplate}>
                    <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                    Load Balanced Demo Template
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setStep(2)}>
                    Start with Empty Template
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 2: OPENING TRIAL BALANCE */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">Opening Trial Balance</h3>
                <p className="text-xs text-muted-foreground">
                  All accounts must balance: Total Debits must equal Total Credits.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={autoBalanceOpeningEquity}
                  disabled={isTbBalanced}
                  className="text-xs"
                >
                  <Sparkles className="mr-1.5 h-3 w-3 text-warning" />
                  Auto-balance to Opening Equity (3000)
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="text-xs"
                  onClick={() =>
                    setTrialBalance((prev) => [
                      ...prev,
                      { account: "5100", name: "Custom Account", debit: "0.00", credit: "0.00" },
                    ])
                  }
                >
                  <Plus className="mr-1.5 h-3 w-3" />
                  Add Row
                </Button>
              </div>
            </div>

            {parseLog && (
              <div className="flex items-center gap-2 rounded bg-muted/40 p-2 text-xs">
                <CheckCircle2 className="h-4 w-4 text-success" />
                <span>Extracted {parseLog.ledgers} Tally ledgers and {parseLog.stock} stock items.</span>
              </div>
            )}

            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-28">Code</TableHead>
                    <TableHead>Account Name</TableHead>
                    <TableHead className="w-36 text-right">Debit (₹)</TableHead>
                    <TableHead className="w-36 text-right">Credit (₹)</TableHead>
                    <TableHead className="w-12 text-center"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {trialBalance.map((row, idx) => (
                    <TableRow key={idx}>
                      <TableCell className="font-mono text-xs">
                        <Input
                          value={row.account}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTrialBalance((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, account: val } : r))
                            );
                          }}
                          className="h-7 text-xs font-mono"
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          value={row.name ?? ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTrialBalance((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, name: val } : r))
                            );
                          }}
                          className="h-7 text-xs"
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          step="0.01"
                          value={row.debit}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTrialBalance((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, debit: val } : r))
                            );
                          }}
                          className="h-7 text-right text-xs font-mono"
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          step="0.01"
                          value={row.credit}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTrialBalance((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, credit: val } : r))
                            );
                          }}
                          className="h-7 text-right text-xs font-mono"
                        />
                      </TableCell>
                      <TableCell className="text-center">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          onClick={() => setTrialBalance((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* Trial Balance Footer & Status */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3 text-xs">
              <div className="flex items-center gap-4">
                <div>
                  <span className="text-muted-foreground">Total Debits: </span>
                  <span className="font-mono font-semibold">₹{toRupeeStr(totalDebits)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Total Credits: </span>
                  <span className="font-mono font-semibold">₹{toRupeeStr(totalCredits)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Difference: </span>
                  <span className={`font-mono font-semibold ${tbDifference === 0 ? "text-success" : "text-destructive"}`}>
                    ₹{toRupeeStr(Math.abs(tbDifference))}
                  </span>
                </div>
              </div>

              <div>
                {isTbBalanced ? (
                  <Badge variant="outline" className="border-success/30 bg-success/10 text-success text-xs">
                    <CheckCircle2 className="mr-1 h-3 w-3" /> Trial Balance is Balanced
                  </Badge>
                ) : (
                  <Badge variant="outline" className="border-destructive/30 bg-destructive/10 text-destructive text-xs">
                    <AlertTriangle className="mr-1 h-3 w-3" /> Unbalanced by ₹{toRupeeStr(Math.abs(tbDifference))}
                  </Badge>
                )}
              </div>
            </div>

            <div className="flex justify-between pt-2">
              <Button variant="outline" size="sm" onClick={() => setStep(1)}>
                <ArrowLeft className="mr-1.5 h-3.5 w-3.5" /> Back to Source
              </Button>
              <Button size="sm" onClick={() => setStep(3)}>
                Next: Subledger Details <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}

        {/* STEP 3: SUBLEDGER DETAILS (AR / AP / STOCK) */}
        {step === 3 && (
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold">Subledger Details & Control Reconciliation</h3>
              <p className="text-xs text-muted-foreground">
                In finOS, individual open items (receivables, payables, stock items) must reconcile exactly with their control accounts.
              </p>
            </div>

            <Tabs defaultValue="ar" className="w-full">
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="ar" className="text-xs flex items-center gap-1.5">
                  Receivables (AR)
                  {isArReconciled ? (
                    <CheckCircle2 className="h-3 w-3 text-success" />
                  ) : (
                    <AlertCircle className="h-3 w-3 text-warning" />
                  )}
                </TabsTrigger>
                <TabsTrigger value="ap" className="text-xs flex items-center gap-1.5">
                  Payables (AP)
                  {isApReconciled ? (
                    <CheckCircle2 className="h-3 w-3 text-success" />
                  ) : (
                    <AlertCircle className="h-3 w-3 text-warning" />
                  )}
                </TabsTrigger>
                <TabsTrigger value="stock" className="text-xs flex items-center gap-1.5">
                  Opening Stock
                  {isStockReconciled ? (
                    <CheckCircle2 className="h-3 w-3 text-success" />
                  ) : (
                    <AlertCircle className="h-3 w-3 text-warning" />
                  )}
                </TabsTrigger>
              </TabsList>

              {/* RECEIVABLES TAB */}
              <TabsContent value="ar" className="space-y-3 pt-2">
                <div className="flex items-center justify-between rounded bg-muted/30 p-2.5 text-xs">
                  <div>
                    <span className="text-muted-foreground">Account 1300 Control Balance: </span>
                    <span className="font-mono font-semibold">₹{toRupeeStr(arControlValue)}</span>
                    <span className="mx-2">|</span>
                    <span className="text-muted-foreground">AR Detail Lines Total: </span>
                    <span className="font-mono font-semibold">₹{toRupeeStr(arDetailTotal)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {isArReconciled ? (
                      <Pill tone="success"><CheckCircle2 className="mr-1 h-3 w-3" /> Reconciled</Pill>
                    ) : (
                      <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={syncArControl}>
                        Sync 1300 Control to Detail
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      className="h-6 text-[11px]"
                      onClick={() =>
                        setOpenReceivables((prev) => [
                          ...prev,
                          {
                            partyId: parties.find((p) => p.type !== "supplier")?.id ?? "",
                            partyName: parties.find((p) => p.type !== "supplier")?.name,
                            reference: `OB-AR-${prev.length + 1}`,
                            amount: "0.00",
                            dueDate: cutoffDate,
                          },
                        ])
                      }
                    >
                      <Plus className="mr-1 h-3 w-3" /> Add AR Row
                    </Button>
                  </div>
                </div>

                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Customer / Party</TableHead>
                        <TableHead className="w-32">Reference</TableHead>
                        <TableHead className="w-32">Due Date</TableHead>
                        <TableHead className="w-32 text-right">Amount (₹)</TableHead>
                        <TableHead className="w-10"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {openReceivables.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-4">
                            No open receivables entered. (If Account 1300 balance is ₹0, this is normal).
                          </TableCell>
                        </TableRow>
                      ) : (
                        openReceivables.map((r, idx) => (
                          <TableRow key={idx}>
                            <TableCell>
                              <Select
                                  value={r.partyId}
                                  onValueChange={(val) => {
                                    const p = parties.find((party) => party.id === val);
                                    setOpenReceivables((prev) =>
                                      prev.map((row, i) =>
                                        i === idx ? { ...row, partyId: val, partyName: p?.name } : row
                                      )
                                    );
                                  }}
                                >
                                  <SelectTrigger className="h-7 text-xs flex-1">
                                    <SelectValue placeholder="Select customer" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {parties
                                      .filter((p) => p.type !== "supplier")
                                      .map((p) => (
                                        <SelectItem key={p.id} value={p.id} className="text-xs">
                                          {p.name}
                                        </SelectItem>
                                      ))}
                                  </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell>
                              <Input
                                value={r.reference}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setOpenReceivables((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, reference: val } : row))
                                  );
                                }}
                                className="h-7 text-xs font-mono"
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                type="date"
                                value={r.dueDate}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setOpenReceivables((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, dueDate: val } : row))
                                  );
                                }}
                                className="h-7 text-xs"
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                step="0.01"
                                value={r.amount}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setOpenReceivables((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, amount: val } : row))
                                  );
                                }}
                                className="h-7 text-right text-xs font-mono"
                              />
                            </TableCell>
                            <TableCell>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                onClick={() => setOpenReceivables((prev) => prev.filter((_, i) => i !== idx))}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </TabsContent>

              {/* PAYABLES TAB */}
              <TabsContent value="ap" className="space-y-3 pt-2">
                <div className="flex items-center justify-between rounded bg-muted/30 p-2.5 text-xs">
                  <div>
                    <span className="text-muted-foreground">Account 2000 Credit Balance: </span>
                    <span className="font-mono font-semibold">₹{toRupeeStr(Math.abs(apControlValue))}</span>
                    <span className="mx-2">|</span>
                    <span className="text-muted-foreground">AP Detail Lines Total: </span>
                    <span className="font-mono font-semibold">₹{toRupeeStr(apDetailTotalNatural)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {isApReconciled ? (
                      <Pill tone="success"><CheckCircle2 className="mr-1 h-3 w-3" /> Reconciled</Pill>
                    ) : (
                      <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={syncApControl}>
                        Sync 2000 Control to Detail
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      className="h-6 text-[11px]"
                      onClick={() =>
                        setOpenPayables((prev) => [
                          ...prev,
                          {
                            supplierId: parties.find((p) => p.type !== "customer")?.id ?? "",
                            supplierName: parties.find((p) => p.type !== "customer")?.name,
                            reference: `OB-AP-${prev.length + 1}`,
                            amount: "0.00",
                            dueDate: cutoffDate,
                          },
                        ])
                      }
                    >
                      <Plus className="mr-1 h-3 w-3" /> Add AP Row
                    </Button>
                  </div>
                </div>

                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Supplier / Vendor</TableHead>
                        <TableHead className="w-32">Reference</TableHead>
                        <TableHead className="w-32">Due Date</TableHead>
                        <TableHead className="w-32 text-right">Payable (₹)</TableHead>
                        <TableHead className="w-10"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {openPayables.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-4">
                            No open payables entered. (If Account 2000 balance is ₹0, this is normal).
                          </TableCell>
                        </TableRow>
                      ) : (
                        openPayables.map((r, idx) => (
                          <TableRow key={idx}>
                            <TableCell>
                              <Select
                                  value={r.supplierId}
                                  onValueChange={(val) => {
                                    const p = parties.find((party) => party.id === val);
                                    setOpenPayables((prev) =>
                                      prev.map((row, i) =>
                                        i === idx ? { ...row, supplierId: val, supplierName: p?.name } : row
                                      )
                                    );
                                  }}
                                >
                                  <SelectTrigger className="h-7 text-xs flex-1">
                                    <SelectValue placeholder="Select supplier" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {parties
                                      .filter((p) => p.type !== "customer")
                                      .map((p) => (
                                        <SelectItem key={p.id} value={p.id} className="text-xs">
                                          {p.name}
                                        </SelectItem>
                                      ))}
                                  </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell>
                              <Input
                                value={r.reference}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setOpenPayables((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, reference: val } : row))
                                  );
                                }}
                                className="h-7 text-xs font-mono"
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                type="date"
                                value={r.dueDate}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setOpenPayables((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, dueDate: val } : row))
                                  );
                                }}
                                className="h-7 text-xs"
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                step="0.01"
                                value={r.amount}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setOpenPayables((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, amount: val } : row))
                                  );
                                }}
                                className="h-7 text-right text-xs font-mono"
                              />
                            </TableCell>
                            <TableCell>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                onClick={() => setOpenPayables((prev) => prev.filter((_, i) => i !== idx))}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </TabsContent>

              {/* STOCK TAB */}
              <TabsContent value="stock" className="space-y-3 pt-2">
                <div className="flex items-center justify-between rounded bg-muted/30 p-2.5 text-xs">
                  <div>
                    <span className="text-muted-foreground">Account 1400 Control Balance: </span>
                    <span className="font-mono font-semibold">₹{toRupeeStr(inventoryControlValue)}</span>
                    <span className="mx-2">|</span>
                    <span className="text-muted-foreground">Stock Costing Total: </span>
                    <span className="font-mono font-semibold">₹{toRupeeStr(stockDetailTotal)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {isStockReconciled ? (
                      <Pill tone="success"><CheckCircle2 className="mr-1 h-3 w-3" /> Reconciled</Pill>
                    ) : (
                      <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={syncStockControl}>
                        Sync 1400 Control to Stock
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      className="h-6 text-[11px]"
                      onClick={() =>
                        setOpeningStock((prev) => [
                          ...prev,
                          {
                            itemId: items[0]?.id ?? "",
                            itemName: items[0]?.name ?? "Stock Item",
                            locationId: detectedLocationId,
                            quantity: "1",
                            value: "0.00",
                          },
                        ])
                      }
                    >
                      <Plus className="mr-1 h-3 w-3" /> Add Stock Row
                    </Button>
                  </div>
                </div>

                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Catalogue Item</TableHead>
                        <TableHead className="w-28">Location</TableHead>
                        <TableHead className="w-24 text-right">Quantity</TableHead>
                        <TableHead className="w-32 text-right">Total Value (₹)</TableHead>
                        <TableHead className="w-10"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {openingStock.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-4">
                            No opening stock items entered. (If Account 1400 balance is ₹0, this is normal).
                          </TableCell>
                        </TableRow>
                      ) : (
                        openingStock.map((s, idx) => (
                          <TableRow key={idx}>
                            <TableCell>
                              <Select
                                  value={s.itemId}
                                  onValueChange={(val) => {
                                    const itm = items.find((i) => i.id === val);
                                    setOpeningStock((prev) =>
                                      prev.map((row, i) =>
                                        i === idx ? { ...row, itemId: val, itemName: itm?.name } : row
                                      )
                                    );
                                  }}
                                >
                                  <SelectTrigger className="h-7 text-xs flex-1">
                                    <SelectValue placeholder="Select item" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {items.map((i) => (
                                      <SelectItem key={i.id} value={i.id} className="text-xs">
                                        {i.name} ({i.sku})
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell>
                              <Select
                                value={s.locationId}
                                onValueChange={(val) => {
                                  setOpeningStock((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, locationId: val } : row))
                                  );
                                }}
                              >
                                <SelectTrigger className="h-7 text-xs">
                                  <SelectValue placeholder="Select location" />
                                </SelectTrigger>
                                <SelectContent>
                                  {activeLocations.map((location) => (
                                    <SelectItem key={location.id} value={location.id} className="text-xs">
                                      {location.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                step="1"
                                min="0.001"
                                value={s.quantity}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setOpeningStock((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, quantity: val } : row))
                                  );
                                }}
                                className="h-7 text-right text-xs font-mono"
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                step="0.01"
                                value={s.value}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setOpeningStock((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, value: val } : row))
                                  );
                                }}
                                className="h-7 text-right text-xs font-mono"
                              />
                            </TableCell>
                            <TableCell>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                onClick={() => setOpeningStock((prev) => prev.filter((_, i) => i !== idx))}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </TabsContent>
            </Tabs>

            <div className="flex justify-between pt-2">
              <Button variant="outline" size="sm" onClick={() => setStep(2)}>
                <ArrowLeft className="mr-1.5 h-3.5 w-3.5" /> Back to Trial Balance
              </Button>
              <Button size="sm" onClick={() => setStep(4)}>
                Next: Review & Verify <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}

        {/* STEP 4: PREVIEW & PRE-FLIGHT CHECKS */}
        {step === 4 && (
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold">Pre-Flight Verification</h3>
              <p className="text-xs text-muted-foreground">
                Verify all double-entry and subledger reconciliation requirements before committing to the ledger.
              </p>
            </div>

            <div className="space-y-2">
              {preflightChecks.map((check) => (
                <div
                  key={check.id}
                  className={`flex items-start justify-between rounded-lg border p-3 text-xs ${
                    check.passed ? "bg-card border-border" : "bg-destructive/5 border-destructive/30"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {check.passed ? (
                      <CheckCircle2 className="h-4 w-4 text-success shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-medium text-foreground">{check.label}</p>
                      <p className="text-muted-foreground text-[11px]">{check.desc}</p>
                    </div>
                  </div>
                  <div>
                    {check.passed ? (
                      <Pill tone="success">Passed</Pill>
                    ) : (
                      <Pill tone="danger">Fix Required</Pill>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Summary preview */}
            <div className="rounded-lg border bg-muted/20 p-4 space-y-2 text-xs">
              <h4 className="font-semibold text-foreground">Transaction Summary</h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                <div>
                  <span className="text-muted-foreground">Cutoff Date:</span>
                  <p className="font-mono font-medium">{cutoffDate}</p>
                </div>
                <div>
                  <span className="text-muted-foreground">Trial Balance Total:</span>
                  <p className="font-mono font-medium">₹{toRupeeStr(totalDebits)}</p>
                </div>
                <div>
                  <span className="text-muted-foreground">AR / AP Items:</span>
                  <p className="font-mono font-medium">{openReceivables.length} AR / {openPayables.length} AP</p>
                </div>
                <div>
                  <span className="text-muted-foreground">Stock Movements:</span>
                  <p className="font-mono font-medium">{openingStock.length} items</p>
                </div>
              </div>
            </div>

            <div className="flex justify-between pt-2">
              <Button variant="outline" size="sm" onClick={() => setStep(3)}>
                <ArrowLeft className="mr-1.5 h-3.5 w-3.5" /> Back to Subledgers
              </Button>
              <Button
                size="sm"
                disabled={!canPost || loading}
                onClick={handleCommit}
                className="bg-primary text-primary-foreground font-semibold"
              >
                {loading ? (
                  <>
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Posting to Double-Entry Ledger...
                  </>
                ) : (
                  <>
                    <Lock className="mr-1.5 h-3.5 w-3.5" />
                    Post Opening Balances
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {/* STEP 5: SUCCESS STATE */}
        {step === 5 && successResult && (
          <div className="space-y-4 text-center py-6">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success/15 text-success">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <div>
              <h3 className="text-lg font-semibold">Opening Balances Posted Successfully!</h3>
              <p className="text-xs text-muted-foreground max-w-md mx-auto mt-1">
                The opening balance journal has been committed to the double-entry engine with immutable audit trails.
              </p>
            </div>

            <div className="rounded-lg border bg-card p-4 max-w-md mx-auto text-left space-y-2 text-xs">
              <div className="flex justify-between border-b pb-2">
                <span className="text-muted-foreground">Journal ID:</span>
                <span className="font-mono font-semibold">{successResult.journalId}</span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-muted-foreground">Opening Items Attached:</span>
                <span className="font-mono font-semibold">{successResult.openingItems.length} records</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Cutoff Date:</span>
                <span className="font-mono font-semibold">{cutoffDate}</span>
              </div>
            </div>

            <div className="pt-2">
              <Button size="sm" onClick={() => setStep(1)}>
                View Locked Status
              </Button>
            </div>
          </div>
        )}
      </div>
    </SectionCard>
  );
}
