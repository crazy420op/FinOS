// POST /api/v1/einvoice â€” IRN generation with persistent orchestration
// Body: { invoiceId } â€” invoice is resolved from the persisted state.
// Headers: idempotency-key (required in prod), x-workspace-version (optimistic concurrency)
// Returns the full EInvoiceResponse (AckNo, AckDt, IRN) or validation errors.
// IRN artifacts are persisted and returned on repeated requests.
// Production fails closed when unconfigured; never simulates by default in prod.
// UNKNOWN_OUTCOME durably blocks resend; reconciliation requires verified document lookup.
import { NextRequest, NextResponse } from "next/server";
import { apiError, apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { loadWorkspace } from "@/lib/server/workspace";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { idempotencyKey, jsonBody, requiredExpectedVersion } from "@/lib/server/commands";
import { executeIrnGeneration, reconcileIrnStatus, IrnPersistenceError } from "@/lib/server/gstOperations";

export async function POST(req: NextRequest) {
  try {
    const { businessId, business } = await requireApiOrSession(req, "sales.post", { mutation: true });

    // Step 1: Bounded body validation FIRST so oversized requests yield 413
    const body = await jsonBody(req);

    const invoiceId = body?.invoiceId;
    if (!invoiceId || typeof invoiceId !== "string") {
      return setCors(apiError(400, "BAD_REQUEST", "Body must be { invoiceId: string }"));
    }

    // Step 2: Enforce idempotency key for cross-process safety
    const key =
      idempotencyKey(req) ??
      (typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined) ??
      (process.env.NODE_ENV !== "production" ? `auto-${invoiceId}` : undefined);
    if (!key) {
      return setCors(apiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required for IRN generation."));
    }

    // Step 3: Optimistic concurrency check (required for IRN generation; reconcile runs read-and-finalize)
    const expected = body.action === "reconcile" ? null : requiredExpectedVersion(req, body);
    const workspace = await loadWorkspace(businessId);
    const state = buildUiSnapshot(workspace, business);

    const inv = state.invoices.find((i) => i.id === invoiceId || i.number === invoiceId);
    if (!inv) {
      return setCors(apiError(404, "NOT_FOUND", `Invoice ${invoiceId} not found`));
    }

    const party = state.parties.find((p) => p.id === inv.partyId);
    if (!party) {
      return setCors(apiError(404, "NOT_FOUND", `Party for invoice ${inv.number} not found`));
    }

    if (body.action === "reconcile") {
      const result = await reconcileIrnStatus(businessId, inv.id, { finalize: true });
      return setCors(apiOk({ ok: Boolean(result), invoiceId: inv.id, reconciled: result }));
    }

    // Step 4: Execute IRN generation with persistent orchestration
    const result = await executeIrnGeneration(
      {
        businessId,
        invoiceId: inv.id,
        actorId: businessId,
        idempotencyKey: key,
        expectedVersion: expected,
        body,
      },
      workspace,
      inv,
      party,
      state.business,
      state.items,
    );

    // Build response compatible with existing shape
    const responseBody: Record<string, unknown> = {
      ok: result.ok,
      invoiceId: inv.id,
      replayed: result.replayed ?? false,
      outcome: result.outcome,
      environment: result.environment,
      ...(result.correlationId ? { correlationId: result.correlationId } : {}),
    };

    if (result.response) {
      responseBody.response = result.response;
    }
    if (result.irn) {
      responseBody.irn = result.irn;
      responseBody.ackNo = result.ackNo;
      responseBody.ackDt = result.ackDt;
    }
    if (result.errors) {
      responseBody.errors = result.errors;
    }

    if (!result.ok) {
      if (result.outcome === "UNKNOWN_OUTCOME") {
        return setCors(
          NextResponse.json(
            { data: responseBody, error: { code: "UNKNOWN_OUTCOME", message: result.errors?.[0]?.message ?? "IRN generation unresolved" } },
            { status: 409 },
          ),
        );
      } else if (result.outcome === "FAILED" && result.errors?.some((e) => e.field === "provider")) {
        return setCors(
          NextResponse.json(
            { data: responseBody, error: { code: "IRN_PROVIDER_NOT_CONFIGURED", message: result.errors[0].message } },
            { status: 501 },
          ),
        );
      } else {
        return setCors(
          NextResponse.json(
            { data: responseBody, error: { code: "UNPROCESSABLE_ENTITY", message: result.errors?.[0]?.message ?? "Validation failed" } },
            { status: 422 },
          ),
        );
      }
    }

    return setCors(apiOk(responseBody, { version: workspace.version.toString() }));
  } catch (error) {
    if (error instanceof IrnPersistenceError) return setCors(apiError(503, "IRN_PERSISTENCE_UNAVAILABLE", error.message, { correlationId: error.correlationId }));
    return setCors(handleApiError(error));
  }
}

// GET /api/v1/einvoice?invoiceId=... â€” Reconcile IRN status (read-only)
// Used when a previous generation had UNKNOWN_OUTCOME
// Does NOT mutate state â€” only reads from provider or local persistence
export async function GET(req: NextRequest) {
  try {
    const { businessId, business } = await requireApiOrSession(req, "gst.view", { mutation: false });

    const url = new URL(req.url);
    const invoiceId = url.searchParams.get("invoiceId");
    if (!invoiceId) {
      return setCors(apiError(400, "BAD_REQUEST", "Query parameter invoiceId is required."));
    }

    const workspace = await loadWorkspace(businessId);
    const state = buildUiSnapshot(workspace, business);

    const inv = state.invoices.find((i) => i.id === invoiceId || i.number === invoiceId);
    if (!inv) {
      return setCors(apiError(404, "NOT_FOUND", `Invoice ${invoiceId} not found`));
    }

    // Reconcile IRN status (read-only)
    const reconciled = await reconcileIrnStatus(businessId, inv.id);

    if (!reconciled) {
      return setCors(
        NextResponse.json({
          data: {
            ok: false,
            invoiceId: inv.id,
            message: "No IRN found or reconciliation inconclusive. Verified document lookup required.",
          },
        }),
      );
    }

    return setCors(
      apiOk({
        ok: true,
        invoiceId: inv.id,
        irn: reconciled.irn,
        status: reconciled.status,
        ackNo: reconciled.ackNo,
        ackDt: reconciled.ackDt,
      }),
    );
  } catch (error) {
    if (error instanceof IrnPersistenceError) return setCors(apiError(503, "IRN_PERSISTENCE_UNAVAILABLE", error.message, { correlationId: error.correlationId }));
    return setCors(handleApiError(error));
  }
}