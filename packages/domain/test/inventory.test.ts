import { describe, expect, it } from "vitest";
import { makeFinos, makeItem, qty, rs, BIZ } from "./helpers.js";
import { Money } from "../src/money/index.js";

describe("Inventory multi-godown, batch & FEFO core", () => {
  it("does not consume a default batch twice when remaining stock is expired", () => {
    const f = makeFinos(), item = makeItem(f,"DEFAULT-ONCE","Widget");
    f.inventory.receive(BIZ,item.id,f.locationId,qty("2"),rs("200"),{ kind: "PURCHASE_RECEIPT",id: "default",action: "receive" },"2026-01-01");
    const expired = f.inventory.createBatch(BIZ,item.id,"OLD",{ expiryDate: "2026-02-01" });
    f.inventory.receive(BIZ,item.id,f.locationId,qty("8"),rs("800"),{ kind: "PURCHASE_RECEIPT",id: "old",action: "receive" },"2026-01-01",undefined,{ batchId: expired.id });
    expect(() => f.inventory.issue(BIZ,item.id,f.locationId,qty("4"),{ kind: "SALE_ISSUE",id: "sale",action: "issue" },"2026-03-01")).toThrow(/eligible stock/);
    expect(f.inventory.costing(BIZ,item.id,f.locationId).quantity.toString()).toBe("10");
  });
  it("preserves batch quantity and proportional cost held by a reservation", () => {
    const f = makeFinos(), item = makeItem(f,"RES-COST","Widget");
    const batch = f.inventory.createBatch(BIZ,item.id,"LOT");
    f.inventory.receive(BIZ,item.id,f.locationId,qty("10"),rs("1000"),{ kind: "PURCHASE_RECEIPT",id: "receipt",action: "receive" },"2026-01-01",undefined,{ batchId: batch.id });
    f.inventory.reserve(BIZ,item.id,f.locationId,qty("2"),{ type: "ORDER",id: "hold" },{ batchId: batch.id });
    const result = f.inventory.issue(BIZ,item.id,f.locationId,qty("8"),{ kind: "SALE_ISSUE",id: "sale",action: "issue" },"2026-03-01");
    expect(result.cogs).toEqual(rs("800"));
    expect(f.store.getBatchCosting(BIZ,item.id,f.locationId,batch.id)?.quantity.toString()).toBe("2");
    expect(f.store.getBatchCosting(BIZ,item.id,f.locationId,batch.id)?.totalValue).toEqual(rs("200"));
  });
  it("resolves default godowns and allows setting new default", () => {
    const f = makeFinos();
    // Default location was created in makeFinos()
    const def = f.inventory.getDefaultLocation(BIZ);
    expect(def).toBeDefined();
    expect(def!.isDefault).toBe(true);

    // Create a secondary warehouse
    const loc2 = f.inventory.createLocation(BIZ, "Bhiwandi Godown", {
      code: "BHW-01",
      kind: "WAREHOUSE",
      address: { city: "Bhiwandi", stateCode: "27" },
    });
    expect(loc2.code).toBe("BHW-01");
    expect(loc2.isDefault).toBe(false);

    // Resolving location with undefined resolves default
    const resolvedDefault = f.inventory.resolveLocation(BIZ);
    expect(resolvedDefault.id).toBe(def!.id);

    // Resolving location with explicit id resolves that location
    const resolvedLoc2 = f.inventory.resolveLocation(BIZ, loc2.id);
    expect(resolvedLoc2.id).toBe(loc2.id);

    // Switch default location to loc2
    f.inventory.setDefaultLocation(BIZ, loc2.id);
    expect(f.inventory.getDefaultLocation(BIZ)?.id).toBe(loc2.id);
    expect(f.store.getLocation(BIZ, def!.id)?.isDefault).toBe(false);
  });

  it("enforces batch expiry and quarantine validation", () => {
    const f = makeFinos();
    const item = makeItem(f, "MED-001", "Paracetamol 500mg");

    // Active batch
    const batchActive = f.inventory.createBatch(BIZ, item.id, "BAT-ACT-01", {
      manufacturingDate: "2026-01-01",
      expiryDate: "2027-01-01",
    });
    expect(() => f.inventory.assertBatchUsable(batchActive, "2026-06-01")).not.toThrow();

    // Expired batch
    const batchExpired = f.inventory.createBatch(BIZ, item.id, "BAT-EXP-01", {
      manufacturingDate: "2025-01-01",
      expiryDate: "2026-01-01",
    });
    expect(() => f.inventory.assertBatchUsable(batchExpired, "2026-06-01")).toThrow(/expired/);

    // Quarantined batch
    const batchQuarantine = f.inventory.createBatch(BIZ, item.id, "BAT-QRN-01", {
      manufacturingDate: "2026-01-01",
      expiryDate: "2027-01-01",
    });
    const quarantined = f.inventory.quarantineBatch(BIZ, batchQuarantine.id);
    expect(() => f.inventory.assertBatchUsable(quarantined, "2026-06-01")).toThrow(/quarantine/);

    // Release quarantine restores usability
    const released = f.inventory.releaseQuarantine(BIZ, batchQuarantine.id);
    expect(() => f.inventory.assertBatchUsable(released, "2026-06-01")).not.toThrow();
  });

  it("allocates stock using FEFO (First-Expired, First-Out) across batches", () => {
    const f = makeFinos();
    const item = makeItem(f, "CHM-001", "Chemical Reagent");
    const locId = f.locationId;

    // Batch 1: Expiry 2026-08-01, 10 units @ Rs 100 = Rs 1,000
    const b1 = f.inventory.createBatch(BIZ, item.id, "BATCH-AUG", {
      expiryDate: "2026-08-01",
    });
    f.inventory.receive(
      BIZ,
      item.id,
      locId,
      qty("10"),
      rs("1000.00"),
      { kind: "PURCHASE_RECEIPT", id: "pr-1", action: "receive" },
      "2026-05-01",
      undefined,
      { batchId: b1.id },
    );

    // Batch 2: Expiry 2026-06-01 (Earlier!), 10 units @ Rs 120 = Rs 1,200
    const b2 = f.inventory.createBatch(BIZ, item.id, "BATCH-JUN", {
      expiryDate: "2026-06-01",
    });
    f.inventory.receive(
      BIZ,
      item.id,
      locId,
      qty("10"),
      rs("1200.00"),
      { kind: "PURCHASE_RECEIPT", id: "pr-2", action: "receive" },
      "2026-05-01",
      undefined,
      { batchId: b2.id },
    );

    // Total on hand: 20 units. Total value = 1,000 + 1,200 = 2,200.
    const overallCosting = f.inventory.costing(BIZ, item.id, locId);
    expect(overallCosting.quantity.toString()).toBe("20");
    expect(overallCosting.totalValue).toEqual(rs("2200.00"));

    // Issue 15 units without specifying batch:
    // FEFO must consume all 10 from Batch 2 (earlier expiry June 2026) first,
    // then 5 from Batch 1 (August 2026).
    const issueResult = f.inventory.issue(
      BIZ,
      item.id,
      locId,
      qty("15"),
      { kind: "SALE_ISSUE", id: "inv-1", action: "post" },
      "2026-05-10",
    );

    // COGS: 10 units @ 120 (1200) + 5 units @ 100 (500) = 1700
    expect(issueResult.cogs).toEqual(rs("1700.00"));
    expect(issueResult.batchAllocations).toHaveLength(2);
    expect(issueResult.batchAllocations[0]!.batchId).toBe(b2.id);
    expect(issueResult.batchAllocations[0]!.quantity.toString()).toBe("10");
    expect(issueResult.batchAllocations[1]!.batchId).toBe(b1.id);
    expect(issueResult.batchAllocations[1]!.quantity.toString()).toBe("5");

    // Remaining stock in Batch 2 should be 0, in Batch 1 should be 5
    const b2Costing = f.store.getBatchCosting(BIZ, item.id, locId, b2.id);
    expect(b2Costing?.quantity.isZero()).toBe(true);
    const b1Costing = f.store.getBatchCosting(BIZ, item.id, locId, b1.id);
    expect(b1Costing?.quantity.toString()).toBe("5");
    expect(b1Costing?.totalValue).toEqual(rs("500.00"));

    // Overall remaining stock: 5 units @ 100 = 500
    const finalCosting = f.inventory.costing(BIZ, item.id, locId);
    expect(finalCosting.quantity.toString()).toBe("5");
    expect(finalCosting.totalValue).toEqual(rs("500.00"));
  });

  it("handles stock reservations preventing over-allocation", () => {
    const f = makeFinos();
    const item = makeItem(f, "RSV-001", "Reserved Component");
    const locId = f.locationId;

    // Receive 10 units @ Rs 200 = Rs 2,000
    f.inventory.receive(
      BIZ,
      item.id,
      locId,
      qty("10"),
      rs("2000.00"),
      { kind: "PURCHASE_RECEIPT", id: "pr-10", action: "receive" },
      "2026-05-01",
    );

    expect(f.inventory.getAvailableQuantity(BIZ, item.id, locId).toString()).toBe("10");

    // Reserve 7 units for an impending order
    const reservation = f.inventory.reserve(
      BIZ,
      item.id,
      locId,
      qty("7"),
      { type: "ORDER", id: "ord-999" },
      { notes: "Customer advance hold" },
    );
    expect(reservation.status).toBe("ACTIVE");
    expect(f.inventory.getReservedQuantity(BIZ, item.id, locId).toString()).toBe("7");
    expect(f.inventory.getAvailableQuantity(BIZ, item.id, locId).toString()).toBe("3");

    // Attempting to issue 5 units should fail because only 3 are unreserved
    expect(() =>
      f.inventory.issue(
        BIZ,
        item.id,
        locId,
        qty("5"),
        { kind: "SALE_ISSUE", id: "inv-2", action: "post" },
        "2026-05-02",
      ),
    ).toThrow(/reserved/i);

    // Issuing 3 units succeeds
    const res = f.inventory.issue(
      BIZ,
      item.id,
      locId,
      qty("3"),
      { kind: "SALE_ISSUE", id: "inv-2", action: "post" },
      "2026-05-02",
    );
    expect(res.costing.quantity.toString()).toBe("7");

    // Fulfill reservation
    f.inventory.fulfillReservation(BIZ, reservation.id);
    expect(f.inventory.getReservedQuantity(BIZ, item.id, locId).isZero()).toBe(true);
    expect(f.inventory.getAvailableQuantity(BIZ, item.id, locId).toString()).toBe("7");
  });

  it("executes two-stage stock transfers preserving total moving-average value across godowns", () => {
    const f = makeFinos();
    const item = makeItem(f, "XFR-001", "Transfer Good");
    const locMain = f.locationId;
    const locBranch = f.inventory.createLocation(BIZ, "Branch Godown", {
      code: "BR-01",
      kind: "WAREHOUSE",
    }).id;

    // Seed Main: 20 units @ Rs 100 = Rs 2,000
    f.inventory.receive(
      BIZ,
      item.id,
      locMain,
      qty("20"),
      rs("2000.00"),
      { kind: "PURCHASE_RECEIPT", id: "pr-m1", action: "receive" },
      "2026-05-01",
    );

    // Seed Branch: 10 units @ Rs 130 = Rs 1,300
    f.inventory.receive(
      BIZ,
      item.id,
      locBranch,
      qty("10"),
      rs("1300.00"),
      { kind: "PURCHASE_RECEIPT", id: "pr-b1", action: "receive" },
      "2026-05-01",
    );

    // Total network value before transfer: 2,000 + 1,300 = Rs 3,300
    const mainBefore = f.inventory.costing(BIZ, item.id, locMain);
    const branchBefore = f.inventory.costing(BIZ, item.id, locBranch);
    const networkValueBefore = mainBefore.totalValue.add(branchBefore.totalValue);
    expect(networkValueBefore).toEqual(rs("3300.00"));

    // Step 1: Create Transfer Draft (10 units from Main to Branch)
    const draft = f.inventory.createTransfer(BIZ, {
      sourceLocationId: locMain,
      targetLocationId: locBranch,
      transferDate: "2026-05-05",
      lines: [{ itemId: item.id, quantity: qty("10") }],
    });
    expect(draft.status).toBe("DRAFT");

    // Step 2: Ship transfer -> IN_TRANSIT
    const shipped = f.inventory.shipTransfer(BIZ, draft.id);
    expect(shipped.status).toBe("IN_TRANSIT");
    expect(shipped.lines[0]!.unitValue).toEqual(rs("100.00"));
    expect(shipped.lines[0]!.totalValue).toEqual(rs("1000.00"));

    // Main godown should now have 10 units left @ 100 = 1,000
    const mainAfterShip = f.inventory.costing(BIZ, item.id, locMain);
    expect(mainAfterShip.quantity.toString()).toBe("10");
    expect(mainAfterShip.totalValue).toEqual(rs("1000.00"));

    // Step 3: Receive transfer at Branch godown -> RECEIVED
    const received = f.inventory.receiveTransfer(BIZ, draft.id);
    expect(received.status).toBe("RECEIVED");

    // Branch godown received 10 units with total value of Rs 1,000.
    // Branch had 10 units @ 130 (1,300).
    // Now Branch has 20 units with value = 1,300 + 1,000 = Rs 2,300.
    // (Moving average at branch = 2,300 / 20 = Rs 115.00/unit).
    const branchAfterReceive = f.inventory.costing(BIZ, item.id, locBranch);
    expect(branchAfterReceive.quantity.toString()).toBe("20");
    expect(branchAfterReceive.totalValue).toEqual(rs("2300.00"));

    // Invariant: Total inventory value across Main + Branch is conserved!
    const networkValueAfter = mainAfterShip.totalValue.add(branchAfterReceive.totalValue);
    expect(networkValueAfter).toEqual(rs("3300.00"));
    expect(networkValueAfter.equals(networkValueBefore)).toBe(true);
  });

  it("restores inventory to source godown on transfer cancellation", () => {
    const f = makeFinos();
    const item = makeItem(f, "CAN-001", "Cancellable Good");
    const locMain = f.locationId;
    const locBranch = f.inventory.createLocation(BIZ, "Remote Godown", {
      kind: "WAREHOUSE",
    }).id;

    f.inventory.receive(
      BIZ,
      item.id,
      locMain,
      qty("20"),
      rs("1000.00"),
      { kind: "PURCHASE_RECEIPT", id: "pr-c1", action: "receive" },
      "2026-05-01",
    );

    const xfer = f.inventory.createTransfer(BIZ, {
      sourceLocationId: locMain,
      targetLocationId: locBranch,
      transferDate: "2026-05-05",
      lines: [{ itemId: item.id, quantity: qty("8") }],
    });

    f.inventory.shipTransfer(BIZ, xfer.id);
    expect(f.inventory.costing(BIZ, item.id, locMain).quantity.toString()).toBe("12");

    // Cancel while in-transit
    f.inventory.cancelTransfer(BIZ, xfer.id);
    expect(f.inventory.costing(BIZ, item.id, locMain).quantity.toString()).toBe("20");
    expect(f.inventory.costing(BIZ, item.id, locMain).totalValue).toEqual(rs("1000.00"));
  });
});
