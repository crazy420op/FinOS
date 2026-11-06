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

  <p>Every request requires an API key. Pass it via the <code>x-api-key</code> header or the <code>?api_key=</code> query parameter.</p>

  <pre><span class="muted"># Demo key (read-only, points to seed data):</span>
curl -H "x-api-key: finos_demo_a7b2c9d4e8f1" \\
     https://your-domain.in/api/v1/invoices</pre>

  <h2>Authentication</h2>
  <table>
    <tr><th>Header</th><th>Type</th><th>Description</th></tr>
    <tr><td><code>x-api-key</code></td><td>string</td><td>Per-business API key. Demo key: <code>finos_demo_a7b2c9d4e8f1</code></td></tr>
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
    <tr><td><span class="pill post">POST</span></td><td><code>/einvoice</code></td><td>Generate IRN via NIC-compatible simulator (body: <code>{ invoiceId }</code>) — real SHA-256 derivation + GSTIN checksum validation</td></tr>
    <tr><td><span class="pill get">GET</span></td><td><code>/state</code></td><td>Full workspace snapshot (auto-seeds on first run; no auth)</td></tr>
    <tr><td><span class="pill post">PUT</span></td><td><code>/state</code></td><td>Replace workspace snapshot (client auto-sync; auth required)</td></tr>
  </table>

  <h2>Response envelope</h2>
  <p>All list endpoints return:</p>
  <pre>{ "data": [...], "meta": { "count": N } }</pre>
  <p>Single-resource and computed endpoints return:</p>
  <pre>{ "data": { ... } }</pre>
  <p>Errors:</p>
  <pre>{ "error": { "code": "unauthorized", "message": "..." } }</pre>

  <h2>Example: GSTR-1 download</h2>
  <pre>curl -H "x-api-key: finos_demo_a7b2c9d4e8f1" \\
     "https://your-domain.in/api/v1/gstr1?period=2026-10" \\
     -o gstr1_2026-10.json</pre>

  <h2>Example: Tally XML import</h2>
  <pre>curl -H "x-api-key: finos_demo_a7b2c9d4e8f1" \\
     "https://your-domain.in/api/v1/tally?which=all" \\
     -o finos_tally_import.xml</pre>

  <h2>Example: Generate UPI payment link</h2>
  <pre>curl -X POST -H "x-api-key: finos_demo_a7b2c9d4e8f1" \\
     -H "Content-Type: application/json" \\
     -d '{"upi_id":"anandtraders@upi","payee_name":"Anand Traders","amount_paise":125000,"txn_note":"INV-2627-0001","txn_ref":"INV-2627-0001"}' \\
     https://your-domain.in/api/v1/upi-link</pre>

  <h2>Rate limits</h2>
  <p class="muted">Production tiers: Free 100 req/day · Pro 10,000 req/day · Enterprise unlimited. Demo key is rate-limited to 60 req/min.</p>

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
