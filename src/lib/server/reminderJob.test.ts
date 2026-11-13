import { beforeEach, describe, expect, it, vi } from "vitest";
import { Decimal, MemoryStore, Money } from "@finos/domain";
import type { Invoice as DomainInvoice, Party as DomainParty } from "@finos/domain";
import {
  executeReminderJob,
  queueReminderJob,
  ReminderRecoveryNeededError,
} from "./reminderJob";
import { JobConflictError, JobFencedOutError } from "./backgroundJobs";
import { InputError } from "./commands";
import {
  ReminderAmbiguousOutcomeError,
  ReminderConfigError,
  ReminderRejectionError,
} from "./reminderProvider";
import { invalidateAllWorkspaces } from "./workspace";

const mockPgClient = vi.hoisted(() => ({
  query: vi.fn(),
  release: vi.fn(),
}));

const mockDb = vi.hoisted(() => ({
  withBusiness: vi.fn(async (_businessId: string, fn: (client: typeof mockPgClient) => Promise<unknown>) => {
    return fn(mockPgClient);
  }),
}));

const mockRepo = vi.hoisted(() => ({
  getVersion: vi.fn(),
  hydrate: vi.fn(),
  loadSnapshot: vi.fn(),
  persist: vi.fn(),
}));

vi.mock("./pg", () => ({
  pg: () => mockDb,
  workspaceRepo: () => mockRepo,
}));

vi.mock("./authDb", () => ({
  authPool: () => ({
    query: vi.fn().mockResolvedValue({ rows: [{ upi_id: "merchant@okaxis" }] }),
  }),
}));

const mockBusinessView = vi.hoisted(() => ({
  id: "biz-1",
  name: "Acme Corp",
  legalName: "Acme Private Limited",
  gstin: "27AABCU9603R1ZX",
  state: "Maharashtra",
  stateCode: "27",
  placeOfSupply: "27-Maharashtra",
  upiId: "merchant@okaxis",
}));

vi.mock("./auth", () => ({
  loadBusinessView: async () => mockBusinessView,
}));

const claimToken = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";

const WHATSAPP_ENV = {
  WHATSAPP_API_TOKEN: "test-token",
  WHATSAPP_PHONE_NUMBER_ID: "999888777",
  WHATSAPP_GRAPH_VERSION: "v21.0",
  WHATSAPP_TEMPLATE_NAME: "payment_reminder",
  WHATSAPP_TEMPLATE_LANGUAGE: "en",
};

const SMS_ENV = {
  MSG91_AUTH_KEY: "test-auth-key",
  MSG91_FLOW_TEMPLATE_ID: "flow-12345",
};

function createFixtureParty(id: string, overrides: Partial<DomainParty> = {}): DomainParty {
  return {
    id,
    businessId: "biz-1",
    name: "Customer One",
    kind: "CUSTOMER",
    gstin: "27AABCT1234Q1Z1",
    phone: "9876543210",
    email: "customer@example.com",
    addresses: [],
    creditDays: 30,
    active: true,
    version: 1,
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

function createFixtureInvoice(
  businessId: string,
  id: string,
  partyId: string,
  overrides: Partial<DomainInvoice> = {},
): DomainInvoice {
  return {
    id,
    businessId,
    seriesId: "series-1",
    number: "INV-2026-001",
    status: "POSTED",
    version: 1,
    buyerPartyId: partyId,
    buyerSnapshot: {
      partyId,
      name: "Customer One",
      gstin: "27AABCT1234Q1Z1",
      stateCode: "27",
      addressLines: ["Marine Drive", "Mumbai"],
    },
    placeOfSupply: "27-Maharashtra",
    supplyType: "INTRASTATE",
    invoiceDate: "2026-11-01",
    dueDate: "2026-11-30",
    notes: "Payment due within 30 days",
    lines: [
      {
        id: "line-1",
        itemId: "item-1",
        description: "Consulting Services",
        hsn: "998311",
        quantity: Decimal.one(),
        unit: "NOS",
        unitPrice: Decimal.fromInt(1000),
        discountRate: Decimal.zero(),
        taxableValue: Money.fromPaise(BigInt(100000)),
        taxLines: [],
        taxAmount: Money.fromPaise(BigInt(18000)),
        lineTotal: Money.fromPaise(BigInt(118000)),
        cogs: Money.zero(),
      },
    ],
    totals: {
      taxable: Money.fromPaise(BigInt(100000)),
      tax: Money.fromPaise(BigInt(18000)),
      total: Money.fromPaise(BigInt(118000)),
    },
    journalIds: [],
    createdAt: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

/** Hydrate the mocked workspace repo with a MemoryStore fixture. */
function hydrateWith(store: MemoryStore): void {
  mockRepo.getVersion.mockResolvedValue(BigInt(1));
  mockRepo.hydrate.mockResolvedValue(store.snapshot());
}

/** Outbox+delivery join row for a valid unexpired claim. */
function joinRow(payload: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return {
    rows: [
      {
        id: "job-1",
        aggregate_type: "invoice",
        aggregate_id: "inv-1",
        event_type: "worker.reminder.send",
        payload,
        status: "RUNNING",
        claim_token: claimToken,
        lease_until: new Date(Date.now() + 60000),
        lease_valid: true,
        ...overrides,
      },
    ],
  };
}

function reminderPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    invoiceId: "inv-1",
    invoiceNumber: "INV-2026-001",
    channel: "WHATSAPP",
    partyId: "party-1",
    partyName: "Customer One",
    recipientPhone: "9876543210",
    totalPaise: "118000",
    balancePaise: "118000",
    dueDate: "2026-11-30",
    actorId: "user-1",
    queuedAt: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

/** Standard verify phase: no existing artifact, valid claim. */
function mockValidClaim(payload: Record<string, unknown> = reminderPayload()): void {
  mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // artifact check
  mockPgClient.query.mockResolvedValueOnce(joinRow(payload)); // outbox join
}

/** Current claim fence re-check inside the ledger transaction. */
function mockFenceOk(): void {
  mockPgClient.query.mockResolvedValueOnce({ rows: [{ current_claim: true }] });
}

/** Find the receipt JSON persisted into worker_artifacts (persistJobArtifact $4). */
function persistedReceipt(): Record<string, unknown> | undefined {
  const call = mockPgClient.query.mock.calls.find(
    (c) => String(c[0]).includes("INSERT INTO finos.worker_artifacts"),
  );
  if (!call) return undefined;
  const data = call[1]?.[3];
  return data ? JSON.parse(Buffer.from(data as Buffer).toString("utf8")) : undefined;
}

function ledgerCalls(): string[] {
  return mockPgClient.query.mock.calls
    .filter((c) => String(c[0]).includes("finos.reminder_dispatches"))
    .map((c) => String(c[0]));
}

describe("reminderJob", () => {
  beforeEach(() => {
    invalidateAllWorkspaces();
    vi.resetAllMocks();
    mockRepo.loadSnapshot.mockImplementation(async () => ({
      version: await mockRepo.getVersion(),
      profile: mockBusinessView,
      state: await mockRepo.hydrate(),
    }));
  });

  describe("queueReminderJob", () => {
    it("rejects invalid channel before touching the workspace", async () => {
      await expect(
        queueReminderJob({
          businessId: "biz-1",
          invoiceId: "inv-1",
          channel: "EMAIL" as never,
          idempotencyKey: "key-1",
          expectedVersion: BigInt(1),
          body: { kind: "REMINDER", channel: "EMAIL" },
        }),
      ).rejects.toThrow(InputError);
      expect(mockRepo.persist).not.toHaveBeenCalled();
    });

    it("rejects non-POSTED invoices before queueing", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(
        createFixtureInvoice("biz-1", "inv-1", "party-1", { status: "VALIDATED" }),
      );
      hydrateWith(store);

      await expect(
        queueReminderJob({
          businessId: "biz-1",
          invoiceId: "inv-1",
          channel: "WHATSAPP",
          idempotencyKey: "key-1",
          expectedVersion: BigInt(1),
          body: { kind: "REMINDER", invoiceId: "inv-1", channel: "WHATSAPP" },
        }),
      ).rejects.toThrow(InputError);
      expect(mockRepo.persist).not.toHaveBeenCalled();
    });

    it("rejects invoices with zero balance (already paid or credited)", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(
        createFixtureInvoice("biz-1", "inv-1", "party-1", {
          totals: {
            taxable: Money.fromPaise(BigInt(0)),
            tax: Money.fromPaise(BigInt(0)),
            total: Money.fromPaise(BigInt(0)),
          },
        }),
      );
      hydrateWith(store);

      await expect(
        queueReminderJob({
          businessId: "biz-1",
          invoiceId: "inv-1",
          channel: "WHATSAPP",
          idempotencyKey: "key-1",
          expectedVersion: BigInt(1),
          body: { kind: "REMINDER", invoiceId: "inv-1", channel: "WHATSAPP" },
        }),
      ).rejects.toThrow(/already paid or credited/);
      expect(mockRepo.persist).not.toHaveBeenCalled();
    });

    it("rejects invoices without a buyer party or party phone", async () => {
      const store = new MemoryStore();
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-missing"));
      hydrateWith(store);

      await expect(
        queueReminderJob({
          businessId: "biz-1",
          invoiceId: "inv-1",
          channel: "WHATSAPP",
          idempotencyKey: "key-1",
          expectedVersion: BigInt(1),
          body: { kind: "REMINDER", invoiceId: "inv-1", channel: "WHATSAPP" },
        }),
      ).rejects.toThrow(/Buyer party/);

      const store2 = new MemoryStore();
      store2.insertParty(createFixtureParty("party-2", { phone: undefined }));
      store2.insertInvoice(createFixtureInvoice("biz-1", "inv-2", "party-2"));
      invalidateAllWorkspaces();
      hydrateWith(store2);

      await expect(
        queueReminderJob({
          businessId: "biz-1",
          invoiceId: "inv-2",
          channel: "WHATSAPP",
          idempotencyKey: "key-2",
          expectedVersion: BigInt(1),
          body: { kind: "REMINDER", invoiceId: "inv-2", channel: "WHATSAPP" },
        }),
      ).rejects.toThrow(/phone number/);
      expect(mockRepo.persist).not.toHaveBeenCalled();
    });

    it("enqueues worker.reminder.send with server-sourced payload only", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);
      mockRepo.persist.mockResolvedValue(BigInt(2));

      const result = await queueReminderJob({
        businessId: "biz-1",
        invoiceId: "inv-1",
        channel: "WHATSAPP",
        idempotencyKey: "key-1",
        expectedVersion: BigInt(1),
        actorId: "user-1",
        body: {
          kind: "REMINDER",
          invoiceId: "inv-1",
          channel: "WHATSAPP",
          // Untrusted client financial/message data must never be stored
          balancePaise: 42,
          message: "please pay",
          recipientPhone: "0000000000",
        },
      });

      expect(result.replayed).toBe(false);
      expect(result.data.kind).toBe("REMINDER");
      expect(result.data.status).toBe("queued");
      expect(result.data.invoiceId).toBe("inv-1");
      expect(mockRepo.persist).toHaveBeenCalledOnce();

      const call = mockRepo.persist.mock.calls[0];
      const changes = Array.isArray(call[2]) ? call[2] : call[0];
      const outboxChange = Array.isArray(changes)
        ? changes.find((c: any) => c.op === "outbox_insert")
        : undefined;
      expect(outboxChange).toBeDefined();
      const msg = (outboxChange as any).record;
      expect(msg.eventType).toBe("worker.reminder.send");
      expect(msg.aggregateId).toBe("inv-1");
      // Server-sourced canonical values
      expect(msg.payload).toMatchObject({
        invoiceId: "inv-1",
        invoiceNumber: "INV-2026-001",
        channel: "WHATSAPP",
        partyId: "party-1",
        partyName: "Customer One",
        recipientPhone: "9876543210",
        totalPaise: "118000",
        balancePaise: "118000",
      });
      // Client-supplied financial/message data must NOT be in the payload
      expect(msg.payload).not.toHaveProperty("message");
      expect(msg.payload.balancePaise).toBe("118000");
      expect(msg.payload.recipientPhone).toBe("9876543210");
    });

    it("replays the same idempotency key without duplicate outbox writes", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);
      mockRepo.persist.mockResolvedValue(BigInt(2));

      const first = await queueReminderJob({
        businessId: "biz-1",
        invoiceId: "inv-1",
        channel: "WHATSAPP",
        idempotencyKey: "key-replay",
        expectedVersion: BigInt(1),
        body: { kind: "REMINDER", invoiceId: "inv-1", channel: "WHATSAPP" },
      });
      expect(first.replayed).toBe(false);
      expect(mockRepo.persist).toHaveBeenCalledTimes(1);

      // Version advanced by the first command; the cached workspace replays.
      mockRepo.getVersion.mockResolvedValue(BigInt(2));
      const second = await queueReminderJob({
        businessId: "biz-1",
        invoiceId: "inv-1",
        channel: "WHATSAPP",
        idempotencyKey: "key-replay",
        expectedVersion: BigInt(1),
        body: { kind: "REMINDER", invoiceId: "inv-1", channel: "WHATSAPP" },
      });
      expect(second.replayed).toBe(true);
      expect(second.data.jobId).toBe(first.data.jobId);
      expect(mockRepo.persist).toHaveBeenCalledTimes(1);
    });
  });

  describe("executeReminderJob (fencing and preflight)", () => {
    it("rejects invalid UUID claim token before any DB access", async () => {
      await expect(
        executeReminderJob("biz-1", "job-1", "not-a-uuid"),
      ).rejects.toThrow(InputError);
      expect(mockDb.withBusiness).not.toHaveBeenCalled();
    });

    it("throws JobFencedOutError on expired lease without touching ledger or network", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // artifact check
      mockPgClient.query.mockResolvedValueOnce(
        joinRow(reminderPayload(), { lease_valid: false }),
      );

      const fetchCalls: unknown[] = [];
      await expect(
        executeReminderJob("biz-1", "job-1", claimToken, {
          fetchFn: (async (...args: unknown[]) => {
            fetchCalls.push(args);
            throw new Error("should not fetch");
          }) as typeof fetch,
          env: WHATSAPP_ENV,
        }),
      ).rejects.toThrow(JobFencedOutError);

      expect(mockPgClient.query).toHaveBeenCalledTimes(2);
      expect(fetchCalls).toHaveLength(0);
    });

    it("throws JobFencedOutError on claim token mismatch", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce(
        joinRow(reminderPayload(), { claim_token: "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e" }),
      );

      await expect(
        executeReminderJob("biz-1", "job-1", claimToken, { env: WHATSAPP_ENV }),
      ).rejects.toThrow(JobFencedOutError);
    });

    it("throws JobConflictError when the delivery is not RUNNING", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce(joinRow(reminderPayload(), { status: "PENDING" }));

      await expect(
        executeReminderJob("biz-1", "job-1", claimToken, { env: WHATSAPP_ENV }),
      ).rejects.toThrow(JobConflictError);
    });

    it("reuses an existing artifact idempotently (current claim validated)", async () => {
      mockPgClient.query.mockResolvedValueOnce({
        rows: [{ byte_size: 321, filename: "reminder-job-1.json" }],
      });
      mockPgClient.query.mockResolvedValueOnce(joinRow(reminderPayload()));

      const outcome = await executeReminderJob("biz-1", "job-1", claimToken, { env: WHATSAPP_ENV });
      expect(outcome.status).toBe("completed");
      expect(outcome.reused).toBe(true);
      expect(outcome.byteSize).toBe(321);
      expect(outcome.accepted).toBeUndefined();
      expect(mockPgClient.query).toHaveBeenCalledTimes(2);
    });

    it("fails on missing WhatsApp config BEFORE ledger writes and network", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);
      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // read prior dispatch only

      const fetchCalls: unknown[] = [];
      await expect(
        executeReminderJob("biz-1", "job-1", claimToken, {
          fetchFn: (async (...args: unknown[]) => {
            fetchCalls.push(args);
            throw new Error("should not fetch");
          }) as typeof fetch,
          env: {}, // nothing configured
        }),
      ).rejects.toThrow(ReminderConfigError);

      expect(mockPgClient.query).toHaveBeenCalledTimes(3); // verify plus read-only dispatch check
      expect(ledgerCalls()).toHaveLength(1);
      expect(ledgerCalls()[0]).toContain("SELECT");
      expect(fetchCalls).toHaveLength(0);
    });

    it("fails on missing MSG91 config BEFORE ledger writes and network", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);
      mockValidClaim(reminderPayload({ channel: "SMS" }));
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });

      const fetchCalls: unknown[] = [];
      await expect(
        executeReminderJob("biz-1", "job-1", claimToken, {
          fetchFn: (async (...args: unknown[]) => {
            fetchCalls.push(args);
            throw new Error("should not fetch");
          }) as typeof fetch,
          env: {},
        }),
      ).rejects.toThrow(ReminderConfigError);

      expect(ledgerCalls()).toHaveLength(1);
      expect(ledgerCalls()[0]).toContain("SELECT");
      expect(fetchCalls).toHaveLength(0);
    });

    it("rejects unsupported channel from the outbox payload", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce(joinRow(reminderPayload({ channel: "EMAIL" })));

      await expect(
        executeReminderJob("biz-1", "job-1", claimToken, { env: WHATSAPP_ENV }),
      ).rejects.toThrow(/unsupported reminder channel/);
      expect(mockPgClient.query).toHaveBeenCalledTimes(2);
    });
  });

  describe("executeReminderJob (skip paths)", () => {
    it("skips with a receipt when the invoice is settled at delivery; no message", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(
        createFixtureInvoice("biz-1", "inv-1", "party-1", {
          totals: {
            taxable: Money.fromPaise(BigInt(0)),
            tax: Money.fromPaise(BigInt(0)),
            total: Money.fromPaise(BigInt(0)),
          },
        }),
      );
      hydrateWith(store);

      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // ledger SELECT: none
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] }); // SKIPPED insert
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] }); // artifact insert

      const fetchCalls: unknown[] = [];
      const outcome = await executeReminderJob("biz-1", "job-1", claimToken, {
        fetchFn: (async (...args: unknown[]) => {
          fetchCalls.push(args);
          throw new Error("should not fetch");
        }) as typeof fetch,
        env: WHATSAPP_ENV,
      });

      expect(outcome.status).toBe("completed");
      expect(outcome.skipped).toBe(true);
      expect(outcome.accepted).toBeUndefined();
      expect(fetchCalls).toHaveLength(0);

      const receipt = persistedReceipt();
      expect(receipt?.status).toBe("skipped");
      expect(receipt?.reason).toBe("INVOICE_SETTLED");

      // SKIPPED recorded in the durable ledger
      const dispatchInsert = mockPgClient.query.mock.calls.find(
        (c) => String(c[0]).includes("INSERT INTO finos.reminder_dispatches"),
      );
      expect(dispatchInsert).toBeDefined();
      expect(String(dispatchInsert![0])).toContain("'SKIPPED'");
      // The ledger keeps the canonical skip-time values and reason so a later
      // receipt rebuild cannot turn the skip into a send or rewrite history.
      const storedSkip = JSON.parse(String(dispatchInsert![1][8]));
      expect(storedSkip).toMatchObject({
        invoiceId: "inv-1",
        invoiceNumber: "INV-2026-001",
        partyId: "party-1",
        partyName: "Customer One",
        recipientPhone: "9876543210",
        balancePaise: "0",
        skipReason: "INVOICE_SETTLED",
      });
    });

    it.each(["DRAFT", "VALIDATED"] as const)("skips a %s invoice at execution without dispatch", async (status) => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1", { status }));
      hydrateWith(store);
      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] });
      const fetchFn = vi.fn<typeof fetch>();
      await expect(executeReminderJob("biz-1", "job-1", claimToken, { fetchFn, env: {} })).resolves.toMatchObject({ skipped: true });
      expect(fetchFn).not.toHaveBeenCalled();
      expect(persistedReceipt()?.reason).toBe("INVOICE_NOT_POSTED");
    });

    it("skips with INVOICE_CANCELLED when the invoice no longer exists", async () => {
      const store = new MemoryStore(); // empty workspace
      hydrateWith(store);

      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] });

      const outcome = await executeReminderJob("biz-1", "job-1", claimToken, { env: WHATSAPP_ENV });
      expect(outcome.skipped).toBe(true);
      const receipt = persistedReceipt();
      expect(receipt?.reason).toBe("INVOICE_CANCELLED");
    });

    it("skips with RECIPIENT_MISSING when the current party has no phone", async () => {
      const store = new MemoryStore();
      // The queued payload still has a phone, but the canonical delivery-time
      // party does not: a removed phone must block sending.
      store.insertParty(createFixtureParty("party-1", { phone: undefined }));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);

      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce(joinRow(reminderPayload({ recipientPhone: "9876543210" })));
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] });

      const fetchCalls: unknown[] = [];
      const outcome = await executeReminderJob("biz-1", "job-1", claimToken, {
        fetchFn: (async (...args: unknown[]) => {
          fetchCalls.push(args);
          throw new Error("should not fetch");
        }) as typeof fetch,
        env: WHATSAPP_ENV,
      });

      expect(outcome.skipped).toBe(true);
      expect(fetchCalls).toHaveLength(0);
      const receipt = persistedReceipt();
      expect(receipt?.reason).toBe("RECIPIENT_MISSING");
      expect(receipt?.recipientPhone).toBe("unknown");
    });

    it("does not clobber a prior ACCEPTED dispatch when skipping", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(
        createFixtureInvoice("biz-1", "inv-1", "party-1", {
          totals: {
            taxable: Money.fromPaise(BigInt(0)),
            tax: Money.fromPaise(BigInt(0)),
            total: Money.fromPaise(BigInt(0)),
          },
        }),
      );
      hydrateWith(store);

      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({
        rows: [{ status: "ACCEPTED", provider_ref: "wamid.earlier" }],
      });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] }); // artifact insert

      const outcome = await executeReminderJob("biz-1", "job-1", claimToken, { env: WHATSAPP_ENV });

      expect(outcome.status).toBe("completed");
      expect(outcome.accepted).toBe(true);
      expect(outcome.providerRef).toBe("wamid.earlier");

      // No SKIPPED/SENDING insert happened: only verify + ledger SELECT + artifact
      const dispatchOps = ledgerCalls();
      expect(dispatchOps).toHaveLength(1);
      expect(dispatchOps[0]).toContain("SELECT status, provider_ref");
      const receipt = persistedReceipt();
      expect(receipt?.status).toBe("accepted");
    });

    it("replays the original SKIPPED receipt after later state changes, without sending", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      // The invoice now has an outstanding balance again; the prior SKIPPED
      // row must still be terminal and keep its original reason.
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);

      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            status: "SKIPPED",
            provider_ref: null,
            error_code: "INVOICE_SETTLED",
            request_payload: {
              invoiceId: "inv-1",
              invoiceNumber: "INV-2026-001",
              partyId: "party-1",
              partyName: "Original Party",
              recipientPhone: "9000000000",
              balancePaise: "0",
              dueDate: "2026-11-30",
              skipReason: "INVOICE_SETTLED",
            },
          },
        ],
      });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] }); // artifact insert

      const fetchCalls: unknown[] = [];
      const outcome = await executeReminderJob("biz-1", "job-1", claimToken, {
        fetchFn: (async (...args: unknown[]) => {
          fetchCalls.push(args);
          throw new Error("should not fetch");
        }) as typeof fetch,
        env: WHATSAPP_ENV,
      });

      expect(outcome.status).toBe("completed");
      expect(outcome.skipped).toBe(true);
      expect(fetchCalls).toHaveLength(0);

      const receipt = persistedReceipt();
      expect(receipt).toMatchObject({
        status: "skipped",
        reason: "INVOICE_SETTLED",
        partyName: "Original Party",
        recipientPhone: "9000000000",
        balancePaise: "0",
      });

      // Only the ledger SELECT ran: no resend and no history rewrite.
      const dispatchOps = ledgerCalls();
      expect(dispatchOps).toHaveLength(1);
      expect(dispatchOps[0]).toContain("SELECT status, provider_ref, error_code, request_payload");
    });

    it("requires typed recovery when a prior attempt is SENDING (no double-send)", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);

      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({
        rows: [{ status: "SENDING", provider_ref: null }],
      });

      const fetchCalls: unknown[] = [];
      await expect(
        executeReminderJob("biz-1", "job-1", claimToken, {
          fetchFn: (async (...args: unknown[]) => {
            fetchCalls.push(args);
            throw new Error("should not fetch");
          }) as typeof fetch,
          env: WHATSAPP_ENV,
        }),
      ).rejects.toThrow(ReminderRecoveryNeededError);

      expect(fetchCalls).toHaveLength(0);
      expect(mockPgClient.query).toHaveBeenCalledTimes(3);
    });
  });

  describe("executeReminderJob (provider dispatch)", () => {
    function mockHappyLedger(payload: Record<string, unknown> = reminderPayload()): void {
      mockValidClaim(payload);
      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // ledger SELECT: none
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [] }); // INSERT SENDING
      mockFenceOk();
    }

    function acceptedWhatsAppFetch(): {
      fetchFn: typeof fetch;
      bodies: Array<Record<string, any>>;
      ledgerWritesAtFetch: number[];
    } {
      const bodies: Array<Record<string, any>> = [];
      const ledgerWritesAtFetch: number[] = [];
      const fetchFn = (async (_url: unknown, init?: RequestInit) => {
        ledgerWritesAtFetch.push(
          mockPgClient.query.mock.calls.filter((call) =>
            String(call[0]).includes("finos.reminder_dispatches"),
          ).length,
        );
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(
          JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: "wamid.accepted-1" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as typeof fetch;
      return { fetchFn, bodies, ledgerWritesAtFetch };
    }

    it("dispatches once via WhatsApp and records accepted (not delivered)", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);

      mockHappyLedger();
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [] }); // attempt completion UPDATE
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] }); // artifact insert

      const { fetchFn, bodies } = acceptedWhatsAppFetch();
      const outcome = await executeReminderJob("biz-1", "job-1", claimToken, {
        fetchFn,
        env: WHATSAPP_ENV,
      });

      // Exactly one provider POST
      expect(bodies).toHaveLength(1);
      expect(bodies[0].to).toBe("9876543210");
      expect(bodies[0].type).toBe("template");
      expect(bodies[0].template.name).toBe("payment_reminder");
      // Server-sourced template variables
      expect(bodies[0].template.components[0].parameters).toEqual([
        { type: "text", text: "Customer One" },
        { type: "text", text: "INV-2026-001" },
        { type: "text", text: "₹1180.00" },
        { type: "text", text: "2026-11-30" },
      ]);

      expect(outcome.status).toBe("completed");
      expect(outcome.accepted).toBe(true);
      expect(outcome.providerRef).toBe("wamid.accepted-1");
      expect(outcome.skipped).toBeUndefined();
      // Receipt explicitly says accepted, never delivered
      const receipt = persistedReceipt();
      expect(receipt?.status).toBe("accepted");
      expect(receipt?.providerRef).toBe("wamid.accepted-1");
      expect(JSON.stringify(receipt)).not.toContain('"delivered"');

      // Durable attempt row committed before the network request
      const calls = mockPgClient.query.mock.calls.map((c) => String(c[0]));
      const insertIndex = calls.findIndex((c) => c.includes("INSERT INTO finos.reminder_dispatches"));
      const updateIndex = calls.findIndex(
        (c) => c.includes("UPDATE finos.reminder_dispatches") && c.includes("attempt_token = $3"),
      );
      expect(insertIndex).toBeGreaterThanOrEqual(0);
      expect(updateIndex).toBeGreaterThan(insertIndex);

      // Attempt completion uses CAS on attempt_token
      const updateCall = mockPgClient.query.mock.calls[updateIndex];
      expect(updateCall[1][2]).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
    });

    it("dispatches to the current party with exact BigInt balance, not queued values", async () => {
      const store = new MemoryStore();
      // The party was corrected after queueing: delivery must use these values.
      store.insertParty(
        createFixtureParty("party-1", { name: "Renamed Customer", phone: "9123456780" }),
      );
      // 2^53 + 1 paise: Number(paise)/100 would round this to .92.
      const hugeTotal = BigInt("9007199254740993");
      store.insertInvoice(
        createFixtureInvoice("biz-1", "inv-1", "party-1", {
          totals: {
            taxable: Money.fromPaise(hugeTotal),
            tax: Money.fromPaise(BigInt(0)),
            total: Money.fromPaise(hugeTotal),
          },
        }),
      );
      hydrateWith(store);

      mockHappyLedger(
        reminderPayload({
          partyName: "Stale Queued Name",
          recipientPhone: "9000000000",
          balancePaise: "1",
        }),
      );
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [] }); // attempt completion UPDATE
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] }); // artifact insert

      const { fetchFn, bodies, ledgerWritesAtFetch } = acceptedWhatsAppFetch();
      const outcome = await executeReminderJob("biz-1", "job-1", claimToken, {
        fetchFn,
        env: WHATSAPP_ENV,
      });

      expect(outcome.accepted).toBe(true);
      expect(bodies).toHaveLength(1);
      expect(bodies[0].to).toBe("9123456780");
      expect(bodies[0].template.components[0].parameters).toEqual([
        { type: "text", text: "Renamed Customer" },
        { type: "text", text: "INV-2026-001" },
        { type: "text", text: "₹90071992547409.93" },
        { type: "text", text: "2026-11-30" },
      ]);

      // The canonical values were written to the ledger before the network call.
      expect(ledgerWritesAtFetch).toEqual([2]); // SELECT FOR UPDATE + INSERT SENDING
      const insertCall = mockPgClient.query.mock.calls.find((c) =>
        String(c[0]).includes("INSERT INTO finos.reminder_dispatches"),
      );
      expect(insertCall).toBeDefined();
      expect(JSON.parse(String(insertCall![1][6]))).toMatchObject({
        invoiceId: "inv-1",
        invoiceNumber: "INV-2026-001",
        partyId: "party-1",
        partyName: "Renamed Customer",
        recipientPhone: "9123456780",
        balancePaise: "9007199254740993",
        dueDate: "2026-11-30",
      });
    });

    it("fences a stale claim after ledger lock wait before the provider call", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);

      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // ledger SELECT: none
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [] }); // INSERT SENDING
      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // fence: token/lease superseded

      const fetchCalls: unknown[] = [];
      await expect(
        executeReminderJob("biz-1", "job-1", claimToken, {
          fetchFn: (async (...args: unknown[]) => {
            fetchCalls.push(args);
            throw new Error("should not fetch");
          }) as typeof fetch,
          env: WHATSAPP_ENV,
        }),
      ).rejects.toThrow(JobFencedOutError);

      expect(fetchCalls).toHaveLength(0);
      const fenceCall = mockPgClient.query.mock.calls.find((c) =>
        String(c[0]).includes("SELECT 1 FROM finos.outbox_delivery"),
      );
      expect(fenceCall).toBeDefined();
      expect(fenceCall![1]).toEqual(["biz-1", "job-1", claimToken]);
    });

    it("rehydrates an accepted receipt from the recorded dispatch, not later workspace state", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1", { name: "Later Name", phone: "9111111111" }));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);

      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            status: "ACCEPTED",
            provider_ref: "wamid.historical",
            error_code: null,
            request_payload: {
              invoiceId: "inv-1",
              invoiceNumber: "INV-2026-001",
              partyId: "party-1",
              partyName: "Original Party",
              recipientPhone: "9000000000",
              balancePaise: "777700",
              dueDate: "2026-11-30",
            },
          },
        ],
      });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] }); // artifact insert

      const fetchCalls: unknown[] = [];
      const outcome = await executeReminderJob("biz-1", "job-1", claimToken, {
        fetchFn: (async (...args: unknown[]) => {
          fetchCalls.push(args);
          throw new Error("should not fetch");
        }) as typeof fetch,
        env: WHATSAPP_ENV,
      });

      expect(outcome.accepted).toBe(true);
      expect(outcome.providerRef).toBe("wamid.historical");
      expect(fetchCalls).toHaveLength(0);

      const receipt = persistedReceipt();
      expect(receipt).toMatchObject({
        status: "accepted",
        providerRef: "wamid.historical",
        partyId: "party-1",
        partyName: "Original Party",
        recipientPhone: "9000000000",
        balancePaise: "777700",
      });
    });

    it("defers to the ledger on a second execution after acceptance: no second POST", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);

      // Second runner: artifact missing (first runner's lease expired before
      // persist) but the ledger row is ACCEPTED.
      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({
        rows: [{ status: "ACCEPTED", provider_ref: "wamid.first-runner" }],
      });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] }); // artifact insert

      const { fetchFn, bodies } = acceptedWhatsAppFetch();
      const outcome = await executeReminderJob("biz-1", "job-1", claimToken, {
        fetchFn,
        env: WHATSAPP_ENV,
      });

      expect(outcome.status).toBe("completed");
      expect(outcome.accepted).toBe(true);
      expect(outcome.providerRef).toBe("wamid.first-runner");
      // This runner created the receipt itself
      expect(outcome.reused).toBe(false);
      expect(bodies).toHaveLength(0); // zero additional POST
      const receipt = persistedReceipt();
      expect(receipt?.status).toBe("accepted");
    });

    it("marks UNKNOWN on ambiguous outcome and blocks retry with zero additional POST", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);

      // Attempt 1: network dies mid-flight (provider may have received it)
      mockHappyLedger();
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [] }); // UNKNOWN UPDATE

      const fetchCalls: unknown[] = [];
      const failingFetch = (async (...args: unknown[]) => {
        fetchCalls.push(args);
        throw new Error("network died");
      }) as typeof fetch;

      await expect(
        executeReminderJob("biz-1", "job-1", claimToken, { fetchFn: failingFetch, env: WHATSAPP_ENV }),
      ).rejects.toThrow(ReminderAmbiguousOutcomeError);
      expect(fetchCalls).toHaveLength(1);

      const unknownUpdate = mockPgClient.query.mock.calls.find(
        (c) => String(c[0]).includes("SET status = 'UNKNOWN'"),
      );
      expect(unknownUpdate).toBeDefined();

      // Attempt 2 (retry): ledger shows UNKNOWN — typed recovery, NO network
      invalidateAllWorkspaces();
      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({
        rows: [{ status: "UNKNOWN", provider_ref: null }],
      });

      const retryFetch = (async (...args: unknown[]) => {
        fetchCalls.push(args);
        throw new Error("should not fetch");
      }) as typeof fetch;

      await expect(
        executeReminderJob("biz-1", "job-1", claimToken, { fetchFn: retryFetch, env: WHATSAPP_ENV }),
      ).rejects.toThrow(ReminderRecoveryNeededError);

      expect(fetchCalls).toHaveLength(1); // still just the first attempt's POST
    });

    it("treats a definite provider rejection as retryable and records REJECTED", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);

      // Prior attempt was REJECTED (definite) — retry is allowed
      mockValidClaim();
      mockPgClient.query.mockResolvedValueOnce({
        rows: [{ status: "REJECTED", provider_ref: null }],
      });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [] }); // CAS REJECTED -> SENDING
      mockFenceOk();
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [] }); // attempt completion UPDATE

      const bodies: Array<Record<string, any>> = [];
      const fetchFn = (async (_url: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(
          JSON.stringify({
            error: { message: "(#100) Param template invalid", type: "OAuthException", code: 100 },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }) as typeof fetch;

      await expect(
        executeReminderJob("biz-1", "job-1", claimToken, { fetchFn, env: WHATSAPP_ENV }),
      ).rejects.toThrow(ReminderRejectionError);

      expect(bodies).toHaveLength(1);

      const casUpdate = mockPgClient.query.mock.calls.find(
        (c) => String(c[0]).includes("SET status = 'SENDING'") && String(c[0]).includes("status = 'REJECTED'"),
      );
      expect(casUpdate).toBeDefined();
      // The retry attempt records the canonical values it is about to send.
      expect(JSON.parse(String(casUpdate![1][3]))).toMatchObject({
        invoiceId: "inv-1",
        partyId: "party-1",
        partyName: "Customer One",
        recipientPhone: "9876543210",
        balancePaise: "118000",
      });

      const rejectedUpdate = mockPgClient.query.mock.calls.find(
        (c) => String(c[0]).includes("SET status = 'REJECTED'"),
      );
      expect(rejectedUpdate).toBeDefined();
    });

    it("dispatches via MSG91 SMS Flow and records accepted", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);

      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce(joinRow(reminderPayload({ channel: "SMS" })));
      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // ledger SELECT
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [] }); // INSERT SENDING
      mockFenceOk();
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [] }); // attempt completion UPDATE
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] }); // artifact insert

      const bodies: Array<Record<string, any>> = [];
      const fetchFn = (async (url: unknown, init?: RequestInit) => {
        bodies.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return new Response(
          JSON.stringify({ type: "success", request_id: "msg91-request-1" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as typeof fetch;

      const outcome = await executeReminderJob("biz-1", "job-1", claimToken, {
        fetchFn,
        env: SMS_ENV,
      });

      expect(bodies).toHaveLength(1);
      expect(bodies[0].url).toBe("https://control.msg91.com/api/v5/flow");
      expect(bodies[0].body.template_id).toBe("flow-12345");
      expect(bodies[0].body.recipients[0].mobiles).toBe("9876543210");
      expect(bodies[0].body.recipients[0].invoice_number).toBe("INV-2026-001");

      expect(outcome.accepted).toBe(true);
      expect(outcome.providerRef).toBe("msg91-request-1");
      const receipt = persistedReceipt();
      expect(receipt?.status).toBe("accepted");
      expect(receipt?.provider).toBe("MSG91");
    });

    it("keeps the late-accepted providerRef when the artifact persist is fenced out", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      hydrateWith(store);

      mockHappyLedger();
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [] }); // attempt completion UPDATE
      // Artifact persist fenced out: insert 0 rows, no concurrent artifact
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });

      const { fetchFn } = acceptedWhatsAppFetch();
      await expect(executeReminderJob("biz-1", "job-1", claimToken, {
        fetchFn,
        env: WHATSAPP_ENV,
      })).rejects.toBeInstanceOf(JobFencedOutError);
      // Acceptance remains durable even though this stale executor cannot finish.
      const update = mockPgClient.query.mock.calls.find(([sql]) => String(sql).includes("SET status = 'ACCEPTED'"));
      expect(update?.[1][3]).toBe("wamid.accepted-1");
    });
  });
});
