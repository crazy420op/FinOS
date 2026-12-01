// Per-business workspace: a hydrated in-memory domain working set (the
// synchronous domain stays untouched) guarded by an optimistic-concurrency
// version from `finos.business_state`.
//
// Read path (plan §4.2):  loadWorkspace → cache hit / hydrate from Postgres.
// Write path (plan §4.3): runCommand → domain command (sync) → drain the store
// change log → flush + bump version in one transaction → 409 on mismatch.
import {
  BankReconciliationService,
  CatalogueService,
  GstService,
  IdempotencyService,
  InventoryService,
  LedgerService,
  MemoryStore,
  MigrationService,
  PaymentsService,
  PartyService,
  PurchasingService,
  ReportService,
  SalesService,
  TaxService,
  bankAccount,
  standardChart,
  systemClock,
  type MemoryState,
} from "@finos/domain";
import { VersionConflictError } from "@finos/database";
import type { BusinessProfileSnapshot } from "@finos/database";
import { AuthError } from "./auth";
import { workspaceRepo } from "./pg";
import { BoundedCache } from "./boundedCache";

/** Domain application services wired to one business working set. */
export interface WorkspaceServices {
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
  idempotency: IdempotencyService;
}

/** A business working set plus the version it was loaded at. */
export interface Workspace {
  businessId: string;
  version: bigint;
  sellerState?: string;
  store: MemoryStore;
  services: WorkspaceServices;
  /**
   * Set when this command replays a record persisted before request hashing was
   * canonicalized. `executeIdempotent` presents the stored digest so the retry
   * is recognised instead of being reported as a key reuse.
   */
  legacyReplay?: LegacyReplayMatch;
}

export interface CommandOutcome<T> {
  result: T;
  version: bigint;
}

/** Version-check failure surfaced to route handlers as HTTP 409. */
export { VersionConflictError };

// One Node instance per business for v1 (plan §2 decision 4). The map keeps the
// working set warm; `runCommand` bumps the stored version after every flush.
// Pilot capacity: at most 20 resident businesses, expiring after 10 idle minutes.
// This bounds tenant count, not the size of a single tenant's historical data.
const cache = new BoundedCache<string, Workspace>(20, 10 * 60 * 1000);
const pending = new Map<string, Promise<void>>();

/**
 * The business's own GST state code, from its profile (`finos.businesses`).
 * Sales/PurchasingService derive INTRASTATE/INTERSTATE against this code, so it
 * must be the business's real registration state (`state_code`, with
 * `place_of_supply` as fallback) — otherwise non-Maharashtra tenants are
 * validated against the domain's Maharashtra default and their correctly
 * derived invoices get rejected.
 */
function sellerStateOf(business: Pick<BusinessProfileSnapshot, "stateCode" | "placeOfSupply">): string | undefined {
  const code = business.stateCode?.trim().match(/^([0-9]{2})(?:-|$)/)?.[1];
  return code ?? business.placeOfSupply?.trim().match(/^([0-9]{2})(?:-|$)/)?.[1];
}

function makeServices(store: MemoryStore, sellerState?: string): WorkspaceServices {
  const ledger = new LedgerService({ store, audit: store, outbox: store, clock: systemClock });
  const tax = new TaxService(store);
  const inventory = new InventoryService(store);
  const catalogue = new CatalogueService(store);
  const parties = new PartyService(store);
  return {
    ledger,
    tax,
    inventory,
    catalogue,
    parties,
    sales: new SalesService({ store, ledger, tax, inventory, clock: systemClock, sellerState }),
    purchasing: new PurchasingService({ store, ledger, tax, inventory, clock: systemClock, sellerState }),
    payments: new PaymentsService({ store, ledger, clock: systemClock }),
    migration: new MigrationService({ store, ledger, inventory, clock: systemClock }),
    reports: new ReportService({ store }),
    gst: new GstService({ store, clock: systemClock }),
    banking: new BankReconciliationService({ store, ledger: store, clock: systemClock }),
    idempotency: new IdempotencyService({ store, clock: systemClock }),
  };
}

function buildWorkspace(businessId: string, version: bigint, hydration: MemoryState, sellerState?: string): Workspace {
  const store = new MemoryStore();
  store.hydrate(hydration);
  return { businessId, version, sellerState, store, services: makeServices(store, sellerState) };
}

/**
 * Load the business working set, hydrating from Postgres when the cached copy
 * is missing or stale (another writer bumped `finos.business_state`).
 */
export async function loadWorkspace(businessId: string, expectedVersion?: bigint | null): Promise<Workspace> {
  const repo = workspaceRepo();
  const cached = cache.get(businessId);
  if (cached) {
    // Cache validation is a cheap version read; hydration itself is never
    // split across queries.
    const version = await repo.getVersion(businessId);
    if (cached.version === version) {
      if (expectedVersion != null && expectedVersion !== cached.version) {
        throw new VersionConflictError(businessId, cached.version, expectedVersion);
      }
      return cached;
    }
  }
  // One repeatable-read snapshot returns the version, the tenant profile and
  // every hydrated row, so a concurrent commit cannot mix generations.
  const snapshot = await repo.loadSnapshot(businessId);
  if (!snapshot.profile) {
    throw new AuthError(401, "UNAUTHENTICATED", "Business not found.");
  }
  const workspace = buildWorkspace(
    businessId,
    snapshot.version,
    snapshot.state,
    sellerStateOf(snapshot.profile),
  );
  cache.set(businessId, workspace);
  if (expectedVersion != null && expectedVersion !== snapshot.version) {
    throw new VersionConflictError(businessId, snapshot.version, expectedVersion);
  }
  return workspace;
}

/** Drop the cached working set (version conflict, admin reset). */
export function invalidateWorkspace(businessId: string): void {
  cache.delete(businessId);
}

/** Drop every cached working set (national patch, migration). */
export function invalidateAllWorkspaces(): void {
  cache.clear();
}

export interface CommandReplay {
  operation: string;
  key: string;
  requestHash: string;
  legacyRequestHash?: string;
}

export interface LegacyReplayMatch {
  operation: string;
  key: string;
  requestHash: string;
  legacyRequestHash: string;
}

function matchesReplayHash(recordHash: string, replay: CommandReplay): boolean {
  return (
    recordHash === replay.requestHash ||
    (replay.legacyRequestHash !== undefined && recordHash === replay.legacyRequestHash)
  );
}

/**
 * Run a domain command and durably persist its effects.
 *
 * `expectedVersion` pins the version the caller saw (null/undefined: "latest
 * known"). A mismatch throws {@link VersionConflictError} and the cache is
 * invalidated so the next load re-hydrates the authoritative state.
 */
export async function runCommand<T>(
  businessId: string,
  expectedVersion: bigint | null | undefined,
  fn: (workspace: Workspace) => T,
  replay?: CommandReplay,
): Promise<CommandOutcome<T>> {
  const prior = pending.get(businessId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  pending.set(businessId, current);
  await prior;
  try {
    const committed = await loadWorkspace(businessId);
    const conflict = expectedVersion != null && expectedVersion !== committed.version
      ? new VersionConflictError(businessId, committed.version, expectedVersion) : undefined;
    const known = replay ? committed.store.getRecord(businessId, replay.operation, replay.key) : undefined;
    const live = known && known.expiresAt >= systemClock.now() ? known : undefined;
    if (conflict) {
      if (!live || !matchesReplayHash(live.requestHash, replay!)) throw conflict;
    }
    // A record written before canonical request hashing carries the legacy
    // digest. Present it to IdempotencyService only for this exact replay, so the
    // in-flight retry is recognised while the stored record is left untouched.
    const legacyReplay: LegacyReplayMatch | undefined = live && replay?.legacyRequestHash !== undefined
      && live.requestHash === replay.legacyRequestHash && replay.legacyRequestHash !== replay.requestHash
      ? {
        operation: replay.operation,
        key: replay.key,
        requestHash: replay.requestHash,
        legacyRequestHash: replay.legacyRequestHash,
      }
      : undefined;
    // Readers retain the committed store while this command awaits its flush.
    const workspace = buildWorkspace(businessId, committed.version, committed.store.snapshot(), committed.sellerState);
    workspace.legacyReplay = legacyReplay;
    const result = fn(workspace);
    const changes = workspace.store.drainChanges();
    // A known replay may read its result, but stale requests must never publish writes.
    if (conflict && changes.length) throw conflict;
    if (changes.length === 0) return { result, version: workspace.version };
    const version = await workspaceRepo().persist(businessId, workspace.version, changes);
    cache.set(businessId, { ...workspace, version, legacyReplay: undefined });
    return { result, version };
  } catch (error) {
    invalidateWorkspace(businessId);
    throw error;
  } finally {
    if (pending.get(businessId) === current) pending.delete(businessId);
    release();
  }
}

/**
 * Seed wiring helper for scripts/tests: chart of accounts + bank ledger
 * account for a business id. Not exported from routes; seeded businesses
 * already have their chart and this is only needed for a brand-new tenant.
 */
export function seedChartForBusiness(store: MemoryStore, businessId: string, bankName: string): string {
  const bank = bankAccount(businessId, "bank-1", bankName);
  store.seedAccounts([...standardChart(businessId), bank]);
  return bank.code;
}
