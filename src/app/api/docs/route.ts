import { NextResponse } from "next/server";

export const dynamic = "force-static";

export async function GET() {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>finOS API · Developer documentation</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 14px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 920px; margin: 0 auto; padding: 2.5rem 1.25rem; color: #0f172a; background: #fff; }
  @media (prefers-color-scheme: dark) { body { background: #0a0a0a; color: #e5e5e5; } a { color: #5eead4; } code, pre { background: #18181b !important; color: #e5e5e5 !important; } }
  h1 { font-size: 28px; margin: 0 0 0.25rem; }
  h2 { font-size: 18px; margin-top: 2.5rem; border-bottom: 1px solid #e2e8f0; padding-bottom: 0.25rem; }
  @media (prefers-color-scheme: dark) { h2 { border-color: #27272a; } }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; background: #f1f5f9; padding: 2px 5px; border-radius: 3px; }
  pre { background: #f8fafc; padding: 12px 14px; border-radius: 6px; overflow-x: auto; font-size: 12px; line-height: 1.5; }
  table { border-collapse: collapse; width: 100%; margin: 0.75rem 0; font-size: 13px; }
  th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid #e2e8f0; }
  @media (prefers-color-scheme: dark) { th, td { border-color: #27272a; } }
  th { font-weight: 600; }
  .pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
  .get { background: #dcfce7; color: #166534; }
  .post { background: #dbeafe; color: #1e40af; }
  @media (prefers-color-scheme: dark) { .get { background: rgba(34,197,94,0.15); color: #4ade80; } .post { background: rgba(59,130,246,0.15); color: #60a5fa; } }
  .muted { color: #64748b; }
  @media (prefers-color-scheme: dark) { .muted { color: #94a3b8; } }
</style>
</head>
<body>
  <h1>finOS Public API</h1>
  <p class="muted">v1.0.0 · Base URL: <code>/api/v1</code></p>

  <p>Use a signed-in session with a CSRF header for writes, or a per-business API key in the <code>x-api-key</code> header.</p>

  <pre><span class="muted"># Create a key with npm run api-key:create:</span>
curl -H "x-api-key: YOUR_API_KEY" \\
     https://your-domain.in/api/v1/invoices</pre>

  <h2>Authentication</h2>
  <table>
    <tr><th>Header</th><th>Type</th><th>Description</th></tr>
    <tr><td><code>x-api-key</code></td><td>string</td><td>Per-business API key created by an administrator</td></tr>
    <tr><td><code>authorization</code></td><td>string</td><td><code>Bearer YOUR_API_KEY</code>; equivalent to <code>x-api-key</code></td></tr>
    <tr><td><code>x-business-id</code></td><td>string</td><td>Optional. Must match the key's business; a mismatch fails with 403</td></tr>
    <tr><td><code>x-csrf-token</code></td><td>string</td><td>Required for cookie-session writes; must match the <code>finos_csrf</code> cookie</td></tr>
    <tr><td><code>x-workspace-version</code></td><td>string</td><td>Required for every financial write. Send the <code>meta.version</code> your view was loaded at</td></tr>
    <tr><td><code>idempotency-key</code></td><td>string</td><td>Identifies one retriable write. Reuse it after a lost response; use a new key for a new intent</td></tr>
  </table>

  <h2>Write preconditions</h2>
  <p>Every state-changing financial request must send <code>x-workspace-version</code>. If the header or body version is absent the API fails closed with <code>428 PRECONDITION_REQUIRED</code> before running a domain command. If the workspace has changed since that version the API returns <code>409 VERSION_CONFLICT</code> with the current version in <code>error.currentVersion</code>.</p>
  <p>Send an <code>idempotency-key</code> for writes that a client may retry. The same key and the same request body map to one committed financial operation, including after a lost response; a replay returns <code>"replayed": true</code>. Request identity is canonicalized, so JSON object key order and irrelevant <code>version</code> fields do not create a new operation. Reusing a key with different content fails with <code>409 IDEMPOTENCY_CONFLICT</code>. A retry that still carries the older workspace version may replay the committed result instead of returning a version conflict. Keys are required for inventory mutations and background jobs.</p>

  <h2>Business dates</h2>
  <p>Date fields are the Asia/Kolkata calendar date, <code>YYYY-MM-DD</code>; a date is never a UTC timestamp shortened to ten characters. The API validates every supplied date before a domain mutation: an impossible day (for example <code>2026-02-30</code>) or a malformed value fails with <code>400 BAD_REQUEST</code>.</p>
  <table>
    <tr><th>Field</th><th>Endpoints</th></tr>
    <tr><td><code>invoiceDate</code>, <code>dueDate</code></td><td>POST /invoices, POST /invoices/preview</td></tr>
    <tr><td><code>billDate</code>, <code>dueDate</code></td><td>POST /bills</td></tr>
    <tr><td><code>businessDate</code></td><td>POST /receipts, /bill-payments, /bills/{id}/payments, /bills/{id}/returns, /invoices/{id}/credit-notes, /allocations, /supplier-adjustments</td></tr>
    <tr><td><code>effectiveDate</code></td><td>POST /journals</td></tr>
    <tr><td><code>from</code>, <code>to</code></td><td>POST /gst/snapshots</td></tr>
    <tr><td><code>cutoffDate</code>, <code>dueDate</code></td><td>POST /imports/opening-balances</td></tr>
    <tr><td><code>valueDate</code></td><td>POST /bank/statements</td></tr>
  </table>

  <h2>Endpoints</h2>
  <table>
    <tr><th>Method</th><th>Path</th><th>Description</th></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/health</code></td><td>Service health check (no auth)</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/parties</code></td><td>List all parties (customers + suppliers)</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/items</code></td><td>List all items (SKUs, HSN, tax rate, stock)</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/invoices</code></td><td>List all sales invoices (lines, tax, totals)</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/receipts</code></td><td>List all receipts (allocations, methods)</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/journals</code></td><td>List all journal entries (full double-entry)</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/gstr1?period=YYYY-MM</code></td><td>GSTR-1 return JSON (official portal schema)</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/gstr3b?period=YYYY-MM</code></td><td>GSTR-3B return JSON (official portal schema)</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/tally?which=masters|vouchers|daybook|all</code></td><td>Tally Prime XML import file</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/reminders?today=YYYY-MM-DD&upi_id=...</code></td><td>Reminder queue (overdue invoices → WhatsApp/SMS templates)</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/reminders/send</code></td><td>Build + "send" a reminder (returns wa.me deep link) — body: <code>{ invoiceId, channel }</code></td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/upi-link</code></td><td>Generate UPI payment link + QR (body: <code>{upi_id, payee_name, amount_paise, txn_note, txn_ref}</code>)</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/upi-link/verify</code></td><td>Simulated gateway webhook — verify a receipt by txnRef (body: <code>{ txnRef, receiptId?, amountPaise? }</code>)</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/invoices/{id}/pdf</code></td><td>Render invoice as GST tax-invoice PDF (UPI scan-to-pay QR + e-invoice QR)</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/invoices</code></td><td>Create, validate and post an invoice. Body: <code>{ partyId, invoiceDate, dueDate?, placeOfSupply, supplyType, lines }</code></td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/invoices/preview</code></td><td>Read-only line and tax preview (no version or idempotency header)</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/invoices/{id}/post</code></td><td>Post a saved draft invoice</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/invoices/{id}/credit-notes</code></td><td>Issue a credit note; body: <code>{ businessDate, reason, lines: [{ invoiceLineId, quantity }] }</code></td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/bills</code></td><td>Post a supplier bill. Body: <code>{ supplierPartyId, billDate, dueDate?, supplyType?, lines }</code></td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/bills/{id}/payments</code></td><td>Record a bill payment; body: <code>{ amount, businessDate, method? }</code></td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/bills/{id}/returns</code></td><td>Record a purchase return; body: <code>{ businessDate, reason, lines }</code></td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/bill-payments</code></td><td>Pay one or more bills atomically; body: <code>{ businessDate, method, items }</code></td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/receipts</code></td><td>Record a customer receipt and optional allocations</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/journals</code></td><td>Post a balanced manual adjustment journal; body: <code>{ effectiveDate, description, reason, lines }</code></td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/allocations</code></td><td>Allocate a receipt to invoices or an advance</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/items</code>, <code>/parties</code></td><td>Create a catalogue item or party</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/supplier-adjustments</code></td><td>Post a purchase debit or credit note</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/periods</code>, <code>/periods/{key}/close</code>, <code>/periods/{key}/reopen</code></td><td>Open, close or reopen an accounting period</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/gst/snapshots</code>, <code>/gst/snapshots/{id}/review</code></td><td>Prepare or review a GSTR-1/GSTR-3B snapshot</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/bank/accounts</code>, <code>/bank/statements</code>, <code>/bank/match</code></td><td>Create a bank account, import a statement or match a statement row</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/bank/rows/{id}/exclude</code>, <code>/bank/rows/{id}/unmatch</code></td><td>Exclude or unmatch a bank statement row with a reason</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/imports/opening-balances</code></td><td>Commit opening balances and open items at a cutoff date</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/einvoice</code></td><td>Generate an IRN for a posted invoice — body: <code>{ invoiceId }</code>; <code>{ invoiceId, action: "reconcile" }</code> reconciles a pending outcome</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/inventory/{resource}</code></td><td>Godown, batch, reservation and transfer commands; <code>Idempotency-Key</code> is required</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/jobs</code></td><td>List durable background jobs for the business</td></tr>
    <tr><td><span class="pill post">POST</span></td><td><code>/jobs</code></td><td>Queue a PDF, reminder or GST snapshot job; <code>Idempotency-Key</code> is required</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/state</code></td><td>Authenticated full workspace snapshot</td></tr>
  </table>

  <h2>Response envelope</h2>
  <p>All list endpoints return:</p>
  <pre>{ "data": [...], "meta": { "count": N } }</pre>
  <p>Single-resource and computed endpoints return:</p>
  <pre>{ "data": { ... } }</pre>
  <p>Errors:</p>
  <pre>{ "error": { "code": "unauthorized", "message": "..." } }</pre>

  <h2>Example: create and post an invoice</h2>
  <pre>curl -X POST https://your-domain.in/api/v1/invoices \\
     -H "x-api-key: YOUR_API_KEY" \\
     -H "x-workspace-version: 42" \\
     -H "Idempotency-Key: $(uuidgen)" \\
     -H "Content-Type: application/json" \\
     -d '{"partyId":"party-id","invoiceDate":"2026-11-05","placeOfSupply":"27","supplyType":"INTRASTATE",
          "lines":[{"description":"Widget","hsn":"8479","quantity":"1","unit":"NOS","unitPrice":"100.00"}]}'</pre>
  <p>Retry the same key and body after a network failure. Do not reuse the key for a different invoice.</p>

  <h2>Example: GSTR-1 download</h2>
  <pre>curl -H "x-api-key: YOUR_API_KEY" \\
     "https://your-domain.in/api/v1/gstr1?period=2026-10" \\
     -o gstr1_2026-10.json</pre>

  <h2>Example: Tally XML import</h2>
  <pre>curl -H "x-api-key: YOUR_API_KEY" \\
     "https://your-domain.in/api/v1/tally?which=all" \\
     -o finos_tally_import.xml</pre>

  <h2>Example: Generate UPI payment link</h2>
  <pre>curl -X POST -H "x-api-key: YOUR_API_KEY" \\
     -H "Content-Type: application/json" \\
     -d '{"upi_id":"anandtraders@upi","payee_name":"Anand Traders","amount_paise":125000,"txn_note":"INV-2627-0001","txn_ref":"INV-2627-0001"}' \\
     https://your-domain.in/api/v1/upi-link</pre>

  <h2>Rate limits</h2>
  <p class="muted">Rate limits depend on deployment configuration.</p>

  <h2>Webhooks (planned)</h2>
  <table>
    <tr><th>Event</th><th>Payload</th></tr>
    <tr><td><code>invoice.posted</code></td><td>Invoice object</td></tr>
    <tr><td><code>receipt.verified</code></td><td>Receipt object</td></tr>
    <tr><td><code>gstr.filed</code></td><td>Return summary</td></tr>
    <tr><td><code>party.created</code></td><td>Party object</td></tr>
  </table>

  <p class="muted" style="margin-top: 3rem; font-size: 12px;">finOS API · © 2026 · Made in India</p>
</body>
</html>`;
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
