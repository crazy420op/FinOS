import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "@/lib/server/auth";
import { VersionConflictError } from "@finos/database";
import { IdempotencyService, InventoryService, MemoryStore, systemClock } from "@finos/domain";
import { POST, GET } from "./route";

const businessId = "biz-1";

const authMock = vi.hoisted(() => vi.fn());
const workspaceMock = vi.hoisted(() => ({ runCommand: vi.fn(), loadWorkspace: vi.fn() }));

vi.mock("../../_lib", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../_lib")>();
  return { ...actual, requireApiOrSession: authMock };
});
vi.mock("@/lib/server/workspace", () => ({
  runCommand: workspaceMock.runCommand,
  loadWorkspace: workspaceMock.loadWorkspace,
}));

function makeWorkspace() {
  const store = new MemoryStore();
  const inventory = new InventoryService(store);
  const idempotency = new IdempotencyService({ store, clock: systemClock });
  const location = inventory.createLocation(businessId, "Main Godown", {
    code: "MAIN",
    kind: "WAREHOUSE",
  });
  return { store, services: { inventory, idempotency }, locationId: location.id };
}

function runCommandImpl(execute: (workspace: { services: { inventory: InventoryService; idempotency: IdempotencyService }; store: MemoryStore }) => unknown) {
  const workspace = makeWorkspace();
  const result = execute(workspace);
  return { result, version: BigInt(1) };
}

const request = (body: Record<string, unknown>, version?: string) => {
  return new Request("http://localhost/api/v1/inventory/locations", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "idempotency-key": "test-location", ...(version !== undefined ? { "x-workspace-version": version } : {}) },
  });
};

beforeEach(() => {
  vi.resetAllMocks();
  authMock.mockResolvedValue({ businessId, business: {}, auth: { userId: "user-1" } });
  workspaceMock.runCommand.mockImplementation((_biz: string, _version: unknown, execute: unknown) =>
    runCommandImpl(execute as any),
  );
  workspaceMock.loadWorkspace.mockResolvedValue({ store: makeWorkspace().store });
});

describe("POST /api/v1/inventory/locations", () => {
  it("creates a location and returns the workspace version", async () => {
    const response = await POST(request({ name: "East Godown", code: "EAST", kind: "STORE" }, "1"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.location.name).toBe("East Godown");
    expect(body.data.location.code).toBe("EAST");
    expect(body.data.location.kind).toBe("STORE");
    expect(body.meta.version).toBe("1");
    expect(workspaceMock.runCommand).toHaveBeenCalled();
  });

  it("requires name", async () => {
    const response = await POST(request({ code: "NO-NAME" }, "1"));
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("BAD_REQUEST");
  });

  it("requires the workspace version (HTTP 428)", async () => {
    const response = await POST(request({ name: "East Godown" }, undefined));
    expect(response.status).toBe(428);
    expect((await response.json()).error.code).toBe("PRECONDITION_REQUIRED");
  });

  it("returns 409 on workspace version conflict", async () => {
    workspaceMock.runCommand.mockImplementation(() => {
      throw new VersionConflictError(businessId, BigInt(5), BigInt(1));
    });
    const response = await POST(request({ name: "East Godown" }, "1"));
    expect((await response.json()).error.code).toBe("VERSION_CONFLICT");
  });

  it("rejects a STAFF user without inventory.manage", async () => {
    authMock.mockRejectedValue(new AuthError(403, "FORBIDDEN", "Your staff role cannot perform this action."));
    const response = await POST(request({ name: "East Godown" }, "1"));
    expect(response.status).toBe(403);
  });
});

describe("GET /api/v1/inventory/locations", () => {
  it("lists locations for a viewer", async () => {
    const response = await GET(new Request("http://localhost/api/v1/inventory/locations"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.some((l: { name: string }) => l.name === "Main Godown")).toBe(true);
  });
});
