const base = process.env.FINOS_BASE_URL ?? "http://localhost:3011";
const email = process.env.FINOS_OWNER_EMAIL ?? "owner@finos.local";
const password = process.env.FINOS_OWNER_PASSWORD;
if (!password) throw new Error("Set FINOS_OWNER_PASSWORD before the HTTP smoke.");

const login = await fetch(`${base}/api/auth/login`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password }),
});
if (!login.ok) throw new Error(`Login failed: ${login.status} ${await login.text()}`);
const cookies = login.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
const csrf = cookies.split("; ").find((value) => value.startsWith("finos_csrf="))?.slice("finos_csrf=".length);
const session = await fetch(`${base}/api/auth/session`, { headers: { cookie: cookies } });
if (!session.ok) throw new Error(`Session failed: ${session.status} ${await session.text()}`);
const response = await fetch(`${base}/api/v1/state`, { headers: { cookie: cookies } });
if (!response.ok) throw new Error(`State failed: ${response.status} ${await response.text()}`);
const { data } = await response.json();
console.log(`Session OK; ${data.invoices.length} invoices, ${data.receipts.length} receipts, ${data.journals.length} journals`);

const forbidden = await fetch(`${base}/api/v1/receipts`, {
  method: "POST", headers: { cookie: cookies, "content-type": "application/json" }, body: JSON.stringify({}),
});
if (forbidden.status !== 403) throw new Error(`CSRF guard expected 403, got ${forbidden.status}`);
if (!csrf) throw new Error("CSRF cookie missing");
console.log("CSRF guard OK");

const invoice = data.invoices.find((row) => row.status === "posted" && row.total - row.allocated >= 100);
if (!invoice) throw new Error("No open invoice available for the receipt smoke");
const receiptResponse = await fetch(`${base}/api/v1/receipts`, {
  method: "POST",
  headers: { cookie: cookies, "content-type": "application/json", "x-csrf-token": csrf, "idempotency-key": crypto.randomUUID() },
  body: JSON.stringify({ partyId: invoice.partyId, amount: "1.00", method: "BANK_TRANSFER", businessDate: invoice.date,
    allocations: [{ invoiceId: invoice.id, amount: "1.00" }] }),
});
if (!receiptResponse.ok) throw new Error(`Receipt failed: ${receiptResponse.status} ${await receiptResponse.text()}`);
const receipt = (await receiptResponse.json()).data.receipt;
const refreshed = await fetch(`${base}/api/v1/state`, { headers: { cookie: cookies } });
const latest = (await refreshed.json()).data;
if (!latest.receipts.some((row) => row.id === receipt.id) || latest.invoices.find((row) => row.id === invoice.id).allocated < invoice.allocated + 100) throw new Error("Receipt allocation did not round-trip");
console.log("Receipt allocation round-trip OK");

const customer = latest.parties.find((row) => row.type === "customer" || row.type === "both");
const item = latest.items[0];
if (!customer || !item) throw new Error("No customer or item for invoice smoke");
const invoiceResponse = await fetch(`${base}/api/v1/invoices`, {
  method: "POST",
  headers: { cookie: cookies, "content-type": "application/json", "x-csrf-token": csrf, "idempotency-key": crypto.randomUUID() },
  body: JSON.stringify({ partyId: customer.id, invoiceDate: "2026-11-05", placeOfSupply: customer.placeOfSupply || latest.business.placeOfSupply,
    supplyType: "INTRASTATE", lines: [{ id: crypto.randomUUID(), itemId: item.id, description: item.name,
      hsn: item.hsn, quantity: "1", unit: item.unit, unitPrice: "100.00", discountRate: "0" }] }),
});
if (!invoiceResponse.ok) throw new Error(`Invoice failed: ${invoiceResponse.status} ${await invoiceResponse.text()}`);
const posted = (await invoiceResponse.json()).data.invoice;
if (posted.status !== "posted") throw new Error("Invoice was not posted");
console.log(`Invoice posting round-trip OK: ${posted.number}`);

const supplier = latest.parties.find((row) => row.type === "supplier" || row.type === "both");
if (!supplier) throw new Error("No supplier for bill smoke");
const billResponse = await fetch(`${base}/api/v1/bills`, {
  method: "POST",
  headers: { cookie: cookies, "content-type": "application/json", "x-csrf-token": csrf, "idempotency-key": crypto.randomUUID() },
  body: JSON.stringify({ supplierPartyId: supplier.id, billDate: "2026-11-05", supplyType: "INTRASTATE",
    lines: [{ id: crypto.randomUUID(), itemId: item.id, description: item.name, hsn: item.hsn,
      quantity: "1", unitPrice: "100.00", discountRate: "0" }] }),
});
if (!billResponse.ok) throw new Error(`Bill failed: ${billResponse.status} ${await billResponse.text()}`);
const bill = (await billResponse.json()).data.bill;
if (!bill || bill.status !== "posted") throw new Error("Bill was not posted");
console.log(`Bill posting round-trip OK: ${bill.number}`);

const paymentResponse = await fetch(`${base}/api/v1/bill-payments`, {
  method: "POST", headers: { cookie: cookies, "content-type": "application/json", "x-csrf-token": csrf, "idempotency-key": crypto.randomUUID() },
  body: JSON.stringify({ businessDate: "2026-11-05", method: "BANK_TRANSFER", items: [{ billId: bill.id, amount: "1.00" }] }),
});
if (!paymentResponse.ok) throw new Error(`Payment failed: ${paymentResponse.status} ${await paymentResponse.text()}`);
const paymentState = (await (await fetch(`${base}/api/v1/state`, { headers: { cookie: cookies } })).json()).data;
if (paymentState.bills.find((row) => row.id === bill.id).allocated !== 100) throw new Error("Supplier payment did not round-trip");
console.log("Supplier payment round-trip OK");

const settingsResponse = await fetch(`${base}/api/v1/settings`, {
  method: "PUT", headers: { cookie: cookies, "content-type": "application/json", "x-csrf-token": csrf },
  body: JSON.stringify({ settings: { theme: "dark" } }),
});
if (!settingsResponse.ok) throw new Error(`Settings failed: ${settingsResponse.status} ${await settingsResponse.text()}`);
const settingsState = (await (await fetch(`${base}/api/v1/state`, { headers: { cookie: cookies } })).json()).data;
if (settingsState.appState.settings.theme !== "dark") throw new Error("Settings did not round-trip");
console.log("Settings round-trip OK");

const bankCode = settingsState.accounts.find((row) => row.name.includes("HDFC"))?.code;
if (!bankCode) throw new Error("No bank ledger account for reconciliation smoke");
let bankState = (await (await fetch(`${base}/api/v1/bank/statements`, { headers: { cookie: cookies } })).json()).data;
let bankAccountId = bankState.accounts[0]?.id;
if (!bankAccountId) {
  const created = await fetch(`${base}/api/v1/bank/accounts`, { method: "POST", headers: { cookie: cookies, "content-type": "application/json", "x-csrf-token": csrf },
    body: JSON.stringify({ name: "Smoke bank", ledgerAccountCode: bankCode, accountNumberMasked: "****1234", ifsc: "HDFC0000001" }) });
  if (!created.ok) throw new Error(`Bank account failed: ${created.status} ${await created.text()}`);
  bankAccountId = (await created.json()).data.account.id;
}
const reference = `SMOKE-${crypto.randomUUID()}`;
const imported = await fetch(`${base}/api/v1/bank/statements`, { method: "POST", headers: { cookie: cookies, "content-type": "application/json", "x-csrf-token": csrf },
  body: JSON.stringify({ bankAccountId, rows: [{ valueDate: "2026-11-05", reference, amount: "1.00" }] }) });
if (!imported.ok) throw new Error(`Bank import failed: ${imported.status} ${await imported.text()}`);
bankState = (await (await fetch(`${base}/api/v1/bank/statements`, { headers: { cookie: cookies } })).json()).data;
const statementRow = bankState.rows.find((row) => row.reference === reference);
if (!statementRow) throw new Error("Imported row did not round-trip");
const matched = await fetch(`${base}/api/v1/bank/match`, { method: "POST", headers: { cookie: cookies, "content-type": "application/json", "x-csrf-token": csrf },
  body: JSON.stringify({ rowId: statementRow.id, targetType: "RECEIPT", targetId: receipt.id }) });
if (!matched.ok) throw new Error(`Bank match failed: ${matched.status} ${await matched.text()}`);
console.log("Bank import and match round-trip OK");

for (const path of ["/api/v1/reports/trial-balance", "/api/v1/reports/profit-loss", "/api/v1/reports/balance-sheet", "/api/v1/gst?from=2026-11-01&to=2026-11-30", "/api/v1/gstr1?period=2026-11", "/api/v1/gstr3b?period=2026-11", "/api/v1/tally?which=masters"]) {
  const response = await fetch(`${base}${path}`, { headers: { cookie: cookies } });
  if (!response.ok) throw new Error(`${path} failed: ${response.status} ${await response.text()}`);
}
console.log("Reports, GST, and Tally reads OK");

const creditInvoice = await readStateInvoice(posted.id);
async function readStateInvoice(id) {
  const response = await fetch(`${base}/api/v1/invoices/${id}`, { headers: { cookie: cookies } });
  if (!response.ok) throw new Error(`Invoice lookup failed: ${response.status}`);
  return (await response.json()).data;
}
const credit = await fetch(`${base}/api/v1/invoices/${posted.id}/credit-notes`, { method: "POST", headers: { cookie: cookies, "content-type": "application/json", "x-csrf-token": csrf },
  body: JSON.stringify({ businessDate: "2026-11-05", reason: "HTTP smoke", lines: creditInvoice.lines.map((line) => ({ invoiceLineId: line.id, quantity: String(line.qty) })) }) });
if (!credit.ok) throw new Error(`Credit note failed: ${credit.status} ${await credit.text()}`);
console.log("Credit note round-trip OK");

const returned = await fetch(`${base}/api/v1/bills/${bill.id}/returns`, { method: "POST", headers: { cookie: cookies, "content-type": "application/json", "x-csrf-token": csrf },
  body: JSON.stringify({ businessDate: "2026-11-05", reason: "HTTP smoke", lines: bill.lines.map((line) => ({ billLineId: line.id, quantity: String(line.qty) })) }) });
if (!returned.ok) throw new Error(`Purchase return failed: ${returned.status} ${await returned.text()}`);
console.log("Purchase return round-trip OK");

const stale = await fetch(`${base}/api/v1/receipts`, { method: "POST", headers: { cookie: cookies, "content-type": "application/json", "x-csrf-token": csrf, "x-workspace-version": "0" },
  body: JSON.stringify({ partyId: invoice.partyId, amount: "1.00", method: "BANK_TRANSFER", businessDate: invoice.date }) });
if (stale.status !== 409) throw new Error(`Version conflict expected 409, got ${stale.status}: ${await stale.text()}`);
console.log("Workspace conflict guard OK");
