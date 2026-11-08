# finOS Implementation Brief

**Repository**: `C:\Users\harsh\OneDrive\Desktop\finance-os\z.ai2-prototype-FIXED\z.ai2-prototype`
**Status**: Production-ready prototype with dirty worktree

---

## 1. Monorepo Architecture

### Package Structure
- **`packages/`**: 4 core packages
  - `@finos/contracts`: DTOs, validation schemas
  - `@finos/database`: Prisma ORM, SQLite persistence
  - `@finos/domain`: Business logic (money, inventory, ledger, tax)
  - `@finos/integrations`: External connectors (Tally, bank, webhooks)
- **`apps/worker`**: Background processing for async operations
- **Root**: Next.js 13+ app with shared components, API routes

### Technology Stack
- Framework: Next.js 13 App Router
- Database: Prisma + SQLite (650+ constraints, RLS policies)
- Testing: Vitest (unit/integration)
- UI: Tailwind CSS + Radix UI
- Auth: JWT-based sessions with Next.js app router

---

## 2. Core Product Components

### (A) Contextual AI Navigation Copilot
- **Implementation**: `src/components/CommandPalette.tsx`
- **Features**: Natural language commands, keyboard navigation (G+D, N+I shortcuts)
- **Integration**: Wires to module navigation and CRUD operations
- **Scope**: 18 navigation modules + 12 action commands + export/compliance tools

### (B) GST IRN/e-way Bill Integration
- **Database**: `finos.invoice_irns` table with IRN persistence
- **API**: `/api/v1/einvoice` (POST for IRN generation)
- **Implementation**: Real NIC v1.03 algorithm simulation
  - IRN = SHA-256(sellerGstin + financialYear + "INV" + docNumber)
  - GSTIN validation using mod-36 checksum
- **Production Path**: Swap `generateIrn` for signed NIC API call
- **Status**: Simulated transport, production-ready logic

### (C) Multi-Godown Inventory
- **Domain**: `packages/domain/src/inventory/*`
- **Features**: Batches, expiry tracking, transfers, allocation
- **Service**: `InventoryService.ts` with moving-average costing
- **Persistence**: `StockMovement` table, `Item` catalog with SKU/HSN
- **Validation**: Backdated movement prevention, duplicate source detection

---

## 3. Persistence & Data Flow

### Database Schema (Prisma)
- **650+ constraints**: Referential integrity, RLS policies
- **BigInt paise**: Financial precision (₹92 lakh crore max)
- **JSON storage**: Document lines stored as JSON for query flexibility
- **Models**: Business, Party, Item, Invoice, Bill, Receipt, Payment, StockMovement, Journal

### API Layer (v1 Namespace)
```
/api/v1/auth/{login,logout,session}
/api/v1/gst (GSTR-1/3B preparation)
/api/v1/einvoice (IRN operations)
/api/v1/inventory (stock management)
/api/v1/invoices (CRUD)
/api/v1/bill-payments (processing)
/api/v1/tally (export: masters|vouchers|daybook)
/api/v1/reports/{trial-balance, profit-loss, balance-sheet}
```

### State Management
- **Frontend**: Zustand store with React Query
- **Server**: Prisma client caching
- **Events**: Outbox pattern via worker for async operations

---

## 4. Interfaces & Contracts

### Key TypeScript Interfaces
- **`GstRegister`**: HSN-granular tax aggregation
- **`Invoice`**: Full document with line items, tax components
- **`StockLocation`**: Multi-godown support
- **`CommandAction`**: AI copilot command interface

### Validation
- **Zod schemas** in `@finos/contracts`
- **Runtime validation** at API boundaries
- **Immutable value objects** (Money, Decimal)

---

## 5. Tests & Coverage

### Testing Strategy
- **Unit Tests**: Vitest in `packages/*/test/`
- **Integration**: Database roundtrip tests (`database/test/roundtrip.test.ts`)
- **Component**: UI tests in `src/components/**/*.test.tsx`
- **Workflow**: Full business cycle tests (`domain/test/workflow.test.ts`)

### Coverage Gaps
- **GST IRN**: Logic covered, transport not tested in production
- **Inventory**: Basic operations tested, expiry/batches incomplete
- **Security**: RLS policy validation limited
- **Performance**: Large document handling untested

---

## 6. Risks & Technical Debt

### High Priority
1. **Dirty Worktree**: Uncommitted changes require rebase before production
2. **IRN Provider**: Production requires live NIC integration (currently simulated)
3. **Inventory Expiry**: Batch/lot tracking not fully implemented

### Medium Priority
1. **Legacy SQLite**: Migration path to PostgreSQL for scaling
2. **Test Coverage**: Inventory batch operations, security boundaries
3. **Error Handling**: Graceful degradation for external API failures

### Low Priority
1. **UI Polish**: Command palette accessibility improvements
2. **Performance**: Large document loading optimization

---

## 7. Integration Plan & Dependency Order

### Phase 1: Foundation (Week 1-2)
1. **Clean worktree** - rebase all outstanding changes
2. **Database migration** - verify 650+ constraints, backup/restore tested
3. **Authentication** - ensure JWT session flow works with RLS

### Phase 2: Core Features (Week 3-4)
1. **GST IRN Production** - configure real NIC provider credentials
2. **Inventory Multi-godown** - implement location transfers, batch tracking
3. **AI Copilot** - connect command palette to all module actions

### Phase 3: Integration & Testing (Week 5-6)
1. **End-to-end workflows** - purchase→sale→payment→IRN cycle
2. **Performance testing** - large document handling
3. **Security audit** - RLS policy validation

### Critical Dependencies
1. `@finos/domain` → All other packages
2. `@finos/database` → Persistence layer
3. **JWT Auth** → API security foundation
4. **IRN Provider Config** → Legal compliance requirement

---

## 8. Deployment Considerations

### Environment Setup
- **Development**: SQLite with auto-migration
- **Production**: PostgreSQL with connection pooling
- **Backup**: Automated daily snapshots with verification

### Monitoring
- **Error tracking**: Integration failures, validation errors
- **Performance**: Document processing times
- **Compliance**: IRN generation audit trail

---

## 9. Success Criteria

- [ ] All 650+ database constraints pass schema validation
- [ ] GST IRN generates valid NIC-compliant hashes
- [ ] Inventory balances match ledger for all locations
- [ ] Command palette executes all 42 defined actions
- [ ] 80%+ test coverage on critical paths
- [ ] Production-ready authentication with RLS enforcement

---

**Generated**: 2026-11-25
**Warning**: Do not edit files - preserve existing dirty worktree state