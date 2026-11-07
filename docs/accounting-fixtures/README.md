# Accounting fixtures

These fixtures record the illustrative domestic-GST postings from plan §5. They
are reproduced here as the CA-review baseline and are asserted by
`packages/domain/test/workflow.test.ts`. Tax rates are examples, not product
defaults.

## Sale (taxable ₹10,000, illustrative combined tax ₹1,800)

| Event | Debit | Credit |
|---|---|---|
| Invoice posted | Receivables 11,800 | Sales 10,000; Output tax 1,800 |
| Verified full provider receipt | Provider clearing 11,800 | Receivables 11,800 |
| Settlement (fee 20, fee tax 3.60) | Bank 11,776.40; Fees 20; Input tax 3.60 | Provider clearing 11,800 |
| Goods sold (cost 7,000) | COGS 7,000 | Inventory 7,000 |

## Purchase (stock 7,000 + illustrative eligible tax 1,260)

| Event | Debit | Credit |
|---|---|---|
| Stock purchase | Inventory 7,000; Input tax 1,260 | Payables 8,260 |
| Confirmed supplier payment | Payables 8,260 | Bank 8,260 |

## Receipt allocation rules

- Unknown owner → credit **Unallocated receipts** (liability); allocation later
  debits it and credits receivables.
- Partial receipt settles only the applied amount.
- Excess beyond open items → **Customer advances**.
- A provider payment reversal reopens the receivable; it does not reverse the
  sale unless a credit note is also justified.

The end-to-end workflow test closes the cycle
(purchase → sale → partial collection → settlement) and asserts a balanced trial
balance, reconciled inventory control account, and the expected P&L.
