import { DeliveryError, type DurableHandler } from "./durableWorker.js";

async function smallResponse(response: Response): Promise<unknown> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 32_768) { await reader.cancel().catch(() => {}); throw new DeliveryError("EXECUTOR_RESPONSE_TOO_LARGE", false); }
      chunks.push(chunk.value);
    }
  } finally { reader.releaseLock(); }
  const joined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(joined)); } catch { return null; }
}

function workerOrigin(options: { baseUrl: string; apiKey: string }): URL {
  const base = new URL(options.baseUrl);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if ((base.protocol !== "https:" && !(local && base.protocol === "http:")) || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
    throw new Error("Worker base URL must be an HTTPS origin (HTTP is allowed only on loopback)");
  }
  if (!options.apiKey.trim()) throw new Error("Worker API key is required");
  return base;
}

/** Fail before claiming jobs if the service key or application is unavailable. */
export async function verifyWorkerAccess(options: { baseUrl: string; apiKey: string; businessId: string }): Promise<void> {
  const base = workerOrigin(options);
  const response = await fetch(new URL("/api/v1/jobs/worker", base), {
    redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { "x-api-key": options.apiKey, "x-business-id": options.businessId },
  });
  const body = await smallResponse(response) as { data?: { businessId?: string; ready?: boolean } } | null;
  if (!response.ok || body?.data?.ready !== true || body.data.businessId !== options.businessId) {
    throw new Error(`Worker authorization preflight failed (HTTP ${response.status}); no jobs were claimed`);
  }
}

/** Calls the authenticated application executor; no caller-supplied URLs/payloads. */
export function applicationJobHandler(options: { baseUrl: string; apiKey: string; timeoutMs?: number }): DurableHandler {
  const base = workerOrigin(options);
  const timeoutMs = options.timeoutMs ?? 15_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 300_000) throw new RangeError("Invalid worker HTTP timeout");
  return async (message, context) => {
    const response = await fetch(new URL(`/api/v1/jobs/${encodeURIComponent(message.id)}/execute`, base), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)]),
      headers: { "content-type": "application/json", "x-api-key": options.apiKey, "x-business-id": message.businessId, "idempotency-key": context.idempotencyKey },
      body: JSON.stringify({ claimToken: context.claimToken }),
    });
    const body = await smallResponse(response) as { data?: { jobId?: string; status?: string }; error?: { code?: unknown } } | null;
    if (!response.ok) {
      const code = body?.error?.code;
      const safeCode = typeof code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : `HTTP_${response.status}`;
      // Definite provider rejection is safe to retry within the delivery budget;
      // other validation failures and ambiguous outcomes need operator action.
      const operatorRequired = [400, 401, 403, 404, 413].includes(response.status)
        || (response.status === 422 && safeCode !== "PROVIDER_REJECTED")
        || ["PROVIDER_NOT_CONFIGURED", "RECOVERY_NEEDED", "PROVIDER_UNKNOWN", "ARTIFACT_TOO_LARGE"].includes(safeCode);
      throw new DeliveryError(safeCode, !operatorRequired);
    }
    // Do not accept an HTML login page or a malformed success as a completed effect.
    if (body?.data?.jobId !== message.id || body.data.status !== "completed") throw new Error("Application did not confirm this job's completion");
  };
}
